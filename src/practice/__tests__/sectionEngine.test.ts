import { describe, expect, it } from 'vitest';
import type { ScoreNote } from '../../music/types';
import {
  buildNoteWindowOptions,
  buildSuggestedSections,
  createSectionPracticeState,
  createSectionPracticeStateFromNotes,
  extractNoteWindow,
  extractSectionNotes,
  findFirstNonEmptyRange,
  formatNoteWindowLabel,
  formatPassageLabel,
  getNextNoteWindow,
  getNextPassageRange,
  getPrevNoteWindow,
  getPrevPassageRange,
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
  it('builds musical suggested measure chunks covering the entire song for selectable chunk sizes', () => {
    const byTwo = buildSuggestedSections(8, 2);
    expect(byTwo).toHaveLength(4);
    expect(byTwo[0]).toMatchObject({
      id: '1-2',
      range: { startMeasure: 1, endMeasure: 2 },
    });
    expect(byTwo[3]).toMatchObject({
      id: '7-8',
      range: { startMeasure: 7, endMeasure: 8 },
    });

    const byOne = buildSuggestedSections(4, 1);
    expect(byOne).toHaveLength(4);
    expect(byOne[2]).toMatchObject({
      id: '3-3',
      label: 'Comp. 3',
      range: { startMeasure: 3, endMeasure: 3 },
    });

    const byFour = buildSuggestedSections(10, 4);
    expect(byFour).toHaveLength(3);
    expect(byFour[2].range).toEqual({ startMeasure: 9, endMeasure: 10 });

    const whole = buildSuggestedSections(8, 'all');
    expect(whole).toHaveLength(1);
    expect(whole[0].range).toEqual({ startMeasure: 1, endMeasure: 8 });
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

  it('prevents cascading repeated identical notes on a single hold while still confirming when sustained', () => {
    const allNotes = [makeNote(0, 64, 1), makeNote(1, 64, 1)]; // E4 -> E4
    const cfg = { ...CFG, repeatHoldCooldownMs: 200 };
    let state = createSectionPracticeState(allNotes, {
      startMeasure: 1,
      endMeasure: 1,
    });

    // Hold E4 for 10 frames (250ms): confirms note 0 (100ms), stays in cooldown for 150ms without skipping note 1
    let hitCount = 0;
    let passed = false;
    for (let i = 0; i < 10; i++) {
      const res = stepSectionPractice(
        state,
        {
          timestampMs: i * 25,
          midiFloat: 64.0,
          signalState: 'active',
          onsetDetected: i === 0,
        },
        cfg,
      );
      state = res.state;
      if (res.event === 'note-hit') hitCount += 1;
      if (res.event === 'section-passed') passed = true;
    }

    expect(hitCount).toBe(1);
    expect(passed).toBe(false);
    expect(state.position).toBe(1);

    // Continue holding E4 past the remaining cooldown + holdConfirmMs -> passes smoothly
    for (let i = 10; i < 16; i++) {
      const res = stepSectionPractice(
        state,
        {
          timestampMs: i * 25,
          midiFloat: 64.0,
          signalState: 'active',
          onsetDetected: false,
        },
        cfg,
      );
      state = res.state;
      if (res.event === 'section-passed') passed = true;
    }

    expect(passed).toBe(true);
    expect(state.passed).toBe(true);
    expect(state.bestStreak).toBe(2);
    expect(state.noteStatuses[0]).toBe('hit');
    expect(state.noteStatuses[1]).toBe('hit');
  });

  it('advances to the next passage preserving custom measure span (e.g. 5 measures)', () => {
    const next1 = getNextPassageRange({ startMeasure: 1, endMeasure: 5 }, 12);
    expect(next1).toEqual({ startMeasure: 6, endMeasure: 10, extraEndNotes: 0 });

    const next2 = getNextPassageRange(next1!, 12);
    expect(next2).toEqual({ startMeasure: 11, endMeasure: 12, extraEndNotes: 0 });

    const next3 = getNextPassageRange(next2!, 12);
    expect(next3).toBeNull();
  });

  it('extends a measure-based passage by one or more extra notes beyond endMeasure', () => {
    const allNotes = [
      makeNote(0, 60, 1),
      makeNote(1, 62, 1),
      makeNote(2, 64, 2),
      makeNote(3, 65, 2),
      makeNote(4, 67, 3), // Downbeat resolution in measure 3
      makeNote(5, 69, 3),
    ];

    const base = extractSectionNotes(allNotes, { startMeasure: 1, endMeasure: 2 });
    expect(base.map((n) => n.index)).toEqual([0, 1, 2, 3]);

    const plusOne = extractSectionNotes(allNotes, {
      startMeasure: 1,
      endMeasure: 2,
      extraEndNotes: 1,
    });
    expect(plusOne.map((n) => n.index)).toEqual([0, 1, 2, 3, 4]);
    expect(
      formatPassageLabel({ startMeasure: 1, endMeasure: 2, extraEndNotes: 1 }, 4),
    ).toBe('Comp. 1–2 (+1 nota)');

    const plusMany = extractSectionNotes(allNotes, {
      startMeasure: 1,
      endMeasure: 2,
      extraEndNotes: 10, // Clamps safely to end of song
    });
    expect(plusMany.map((n) => n.index)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('skips rest-only intro and interlude blocks automatically', () => {
    // Intro measures 1..4 empty, notes in 5..6, interlude 7..10 empty, notes in 11..12
    const allNotes = [
      makeNote(0, 60, 5),
      makeNote(1, 62, 6),
      makeNote(2, 64, 11),
      makeNote(3, 65, 12),
    ];

    const first = findFirstNonEmptyRange(allNotes, 12, 2, 1);
    expect(first).toEqual({ startMeasure: 5, endMeasure: 6 });

    const playableBlocks = buildSuggestedSections(12, 2, allNotes);
    expect(playableBlocks.map((b) => b.id)).toEqual(['5-6', '11-12']);

    const afterFirst = getNextPassageRange(first, 12, allNotes);
    expect(afterFirst).toEqual({ startMeasure: 11, endMeasure: 12, extraEndNotes: 0 });

    const backToFirst = getPrevPassageRange(afterFirst!, 12, allNotes);
    expect(backToFirst).toEqual({ startMeasure: 5, endMeasure: 6, extraEndNotes: 0 });
  });

  it('supports isolated 2-note and 3-note interval drill windows with prev/next stepping', () => {
    const allNotes = [
      makeNote(0, 60, 1),
      makeNote(1, 67, 1), // 5th leap
      makeNote(2, 65, 1),
      makeNote(3, 64, 2),
      makeNote(4, 62, 2),
    ];

    // 2-note interval drill (notes 1..2 -> C4 to G4)
    const w2 = { startIndex: 0, count: 2 };
    expect(extractNoteWindow(allNotes, w2).map((n) => n.index)).toEqual([0, 1]);
    expect(formatNoteWindowLabel(w2, allNotes.length)).toBe('Notas 1–2');

    const nextW2 = getNextNoteWindow(w2, allNotes.length);
    expect(nextW2).toEqual({ startIndex: 2, count: 2 });
    expect(extractNoteWindow(allNotes, nextW2!).map((n) => n.index)).toEqual([2, 3]);
    expect(getPrevNoteWindow(nextW2!, allNotes.length)).toEqual({ startIndex: 0, count: 2 });

    const opts3 = buildNoteWindowOptions(allNotes.length, 3);
    expect(opts3.map((o) => o.label)).toEqual(['Notas 1–3', 'Notas 4–5']);

    // Stage 2 sequence state directly on a 2-note interval
    const intervalNotes = extractNoteWindow(allNotes, w2);
    const sec = createSectionPracticeStateFromNotes(intervalNotes, 'notes-0-1', {
      startMeasure: 1,
      endMeasure: 1,
    });
    expect(sec.sectionNotes).toHaveLength(2);
    expect(sec.passed).toBe(false);
  });
});
