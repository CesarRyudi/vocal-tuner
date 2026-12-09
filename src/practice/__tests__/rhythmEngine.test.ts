import { describe, expect, it } from 'vitest';
import type { ScoreNote } from '../../music/types';
import {
  startRhythmRun,
  stepRhythmRun,
  type RhythmConfig,
} from '../rhythmEngine';

function makeNote(
  index: number,
  midi: number,
  startBeat: number,
  durationBeats: number,
  measure = 1,
): ScoreNote {
  return {
    id: `n-${index}`,
    index,
    midi,
    step: 'C',
    alter: 0,
    octave: 4,
    startBeat,
    durationBeats,
    measure,
    beatInMeasure: startBeat % 4,
    durationType: 'quarter',
    dotted: false,
  };
}

const CFG: RhythmConfig = {
  bpm: 120, // 500ms per beat
  timeSignature: { beats: 4, beatType: 4 },
  toleranceCents: 25,
  octaveShift: 0,
  anyOctave: false,
};

describe('rhythmEngine (Stage 3 pitch + timing + duration validation)', () => {
  it('scores a clean, on-time, full-duration performance as 100% hit', () => {
    const notes = [
      makeNote(0, 60, 0, 1, 1), // beat 0..1 -> 2000..2500ms (after 4-beat count-in at 500ms)
      makeNote(1, 64, 1, 1, 1), // beat 1..2 -> 2500..3000ms
    ];
    let state = startRhythmRun(notes, CFG.timeSignature, CFG.bpm, 0);
    expect(state.phase).toBe('count-in');
    expect(state.playOriginMs).toBe(2000);

    // Run simulation at 25ms frame steps from t=0 to t=3500ms
    for (let t = 0; t <= 3500; t += 25) {
      let midiFloat: number | null = null;
      if (t >= 2025 && t <= 2475) midiFloat = 60.02;
      else if (t >= 2525 && t <= 2975) midiFloat = 63.98;

      const res = stepRhythmRun(state, t, CFG, {
        timestampMs: t,
        midiFloat,
        signalState: midiFloat !== null ? 'active' : 'idle',
        onsetDetected: t === 2025 || t === 2525,
      });
      state = res.state;
    }

    expect(state.phase).toBe('finished');
    expect(state.summary).not.toBeNull();
    expect(state.summary!.perfectCount).toBe(2);
    expect(state.summary!.missCount).toBe(0);
    expect(state.summary!.overallScore).toBeGreaterThanOrEqual(95);
    expect(state.noteStatuses[0]).toBe('hit');
    expect(state.noteStatuses[1]).toBe('hit');
  });

  it('flags late entrances, short durations, and missed pitches distinctly', () => {
    const notes = [
      makeNote(0, 60, 0, 2, 1), // beat 0..2 -> 2000..3000ms (late + short!)
      makeNote(1, 67, 2, 1, 2), // beat 2..3 -> 3000..3500ms (wrong pitch -> miss!)
    ];
    let state = startRhythmRun(notes, CFG.timeSignature, CFG.bpm, 0);

    for (let t = 0; t <= 4200; t += 25) {
      let midiFloat: number | null = null;
      // Note 0 entered 300ms late (t=2300) and held only 250ms (short of 1000ms written)
      if (t >= 2300 && t <= 2550) midiFloat = 60.0;
      // Note 1 sung completely wrong pitch (62 instead of 67)
      else if (t >= 3000 && t <= 3450) midiFloat = 62.0;

      state = stepRhythmRun(state, t, CFG, {
        timestampMs: t,
        midiFloat,
        signalState: midiFloat !== null ? 'active' : 'idle',
        onsetDetected: t === 2300 || t === 3000,
      }).state;
    }

    expect(state.phase).toBe('finished');
    expect(state.evaluations[0].status).toBe('partial');
    expect(state.evaluations[0].timingVerdict).toBe('late');
    expect(state.noteBadges[0]).toBe('tarde');

    expect(state.evaluations[1].status).toBe('miss');
    expect(state.summary!.missCount).toBe(1);
    expect(state.summary!.weakMeasures).toContain(2);
  });
});
