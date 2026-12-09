import { describe, expect, it } from 'vitest';
import type { ScoreNote } from '../../music/types';
import {
  buildSuggestedSections,
  createSectionPracticeState,
  stepSectionPractice,
  type SectionConfig,
} from '../sectionEngine';

function makeNote(index: number, midi: number, measure: number): ScoreNote {
  return {
    id: `n-${index}`,
    index,
    midi,
    step: 'C',
    alter: 0,
    octave: 4,
    startBeat: index,
    durationBeats: 1,
    measure,
    beatInMeasure: index % 4,
    durationType: 'quarter',
    dotted: false,
  };
}

const CFG: SectionConfig = {
  toleranceCents: 25,
  holdConfirmMs: 100,
  holdDropoutGraceMs: 50,
  attackGraceMs: 160,
  transitionTailGraceMs: 350,
  resetFeedbackMs: 500,
  octaveShift: 0,
  anyOctave: false,
};

describe('sectionEngine (Stage 2 sequential consistency)', () => {
  it('builds musical suggested measure chunks covering the entire song', () => {
    const sections = buildSuggestedSections(8);
    expect(sections).toHaveLength(4);
    expect(sections[0]).toMatchObject({
      id: '1-2',
      range: { startMeasure: 1, endMeasure: 2 },
    });
    expect(sections[3]).toMatchObject({
      id: '7-8',
      range: { startMeasure: 7, endMeasure: 8 },
    });
  });

  it('passes a section only when all notes in the isolated range are hit sequentially', () => {
    const allNotes = [
      makeNote(0, 60, 1),
      makeNote(1, 62, 1),
      makeNote(2, 64, 2),
      makeNote(3, 67, 3), // Outside range 1..2
    ];

    let state = createSectionPracticeState(allNotes, {
      startMeasure: 1,
      endMeasure: 2,
    });
    expect(state.sectionNotes).toHaveLength(3);

    let t = 0;
    const playPitch = (midi: number, frames: number) => {
      let lastEv = 'none';
      for (let i = 0; i < frames; i++) {
        const res = stepSectionPractice(
          state,
          {
            timestampMs: t,
            midiFloat: midi,
            signalState: 'active',
            onsetDetected: i === 0,
          },
          CFG,
        );
        state = res.state;
        if (res.event !== 'none') lastEv = res.event;
        t += 25;
      }
      return lastEv;
    };

    expect(playPitch(60, 5)).toBe('note-hit');
    // Residual release tail of 60 for 100ms right after hitting 60 must NOT reset streak!
    expect(playPitch(60, 4)).toBe('none');
    expect(state.position).toBe(1);

    expect(playPitch(62, 5)).toBe('note-hit');
    expect(playPitch(64, 5)).toBe('section-passed');
    expect(state.passed).toBe(true);
    expect(state.bestStreak).toBe(3);
  });

  it('resets the section streak back to note 0 after a sustained wrong note', () => {
    const allNotes = [
      makeNote(0, 60, 1),
      makeNote(1, 64, 1),
      makeNote(2, 67, 1),
    ];
    let state = createSectionPracticeState(allNotes, {
      startMeasure: 1,
      endMeasure: 1,
    });

    let t = 0;
    // Hit note 0 (C4 = 60)
    for (let i = 0; i < 5; i++) {
      state = stepSectionPractice(
        state,
        {
          timestampMs: t,
          midiFloat: 60,
          signalState: 'active',
          onsetDetected: i === 0,
        },
        CFG,
      ).state;
      t += 25;
    }
    expect(state.position).toBe(1);
    expect(state.currentStreak).toBe(1);

    // Hold wrong pitch F#4 (66) instead of E4 (64) past attackGraceMs -> resets!
    let sawReset = false;
    for (let i = 0; i < 10; i++) {
      const res = stepSectionPractice(
        state,
        {
          timestampMs: t,
          midiFloat: 66,
          signalState: 'active',
          onsetDetected: i === 0,
        },
        CFG,
      );
      state = res.state;
      if (res.event === 'sequence-reset') sawReset = true;
      t += 25;
    }

    expect(sawReset).toBe(true);
    expect(state.liveState).toBe('resetting');
    expect(state.attempts).toBe(2);
    expect(state.bestStreak).toBe(1);

    // Advance past resetFeedbackMs (500ms) -> cleanly ready at position 0
    t += 600;
    state = stepSectionPractice(
      state,
      {
        timestampMs: t,
        midiFloat: null,
        signalState: 'idle',
        onsetDetected: false,
      },
      CFG,
    ).state;

    expect(state.liveState).toBe('waiting');
    expect(state.position).toBe(0);
    expect(state.currentStreak).toBe(0);
    expect(Object.keys(state.noteStatuses)).toHaveLength(0);
  });
});
