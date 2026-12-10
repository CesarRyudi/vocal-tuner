import { describe, expect, it } from 'vitest';
import type { ScoreNote } from '../../music/types';
import {
  createNoteByNoteState,
  jumpNoteByGlobalIndex,
  stepNoteByNote,
  type NoteByNoteConfig,
} from '../noteByNoteEngine';

function makeNote(index: number, midi: number): ScoreNote {
  return {
    id: `n-${index}`,
    index,
    midi,
    step: 'C',
    alter: 0,
    octave: 4,
    startBeat: index,
    durationBeats: 1,
    measure: 1,
    beatInMeasure: index,
    durationType: 'quarter',
    dotted: false,
  };
}

const DEFAULT_CFG: NoteByNoteConfig = {
  toleranceCents: 25,
  holdConfirmMs: 100,
  holdDropoutGraceMs: 60,
  attackGraceMs: 150,
  octaveShift: 0,
  anyOctave: false,
};

describe('noteByNoteEngine', () => {
  it('advances automatically once the target note is held in tune', () => {
    const notes = [makeNote(0, 60), makeNote(1, 64)]; // C4 -> E4
    let state = createNoteByNoteState(notes);

    // Feed 5 frames of 25ms at C4 (+8 cents, within ±25c tolerance)
    let lastEvent = 'none';
    for (let i = 0; i < 5; i++) {
      const res = stepNoteByNote(
        state,
        {
          timestampMs: i * 25,
          midiFloat: 60.08,
          signalState: 'active',
          onsetDetected: i === 0,
        },
        DEFAULT_CFG,
      );
      state = res.state;
      if (res.event !== 'none') lastEvent = res.event;
    }

    expect(lastEvent).toBe('note-hit');
    expect(state.currentIndex).toBe(1);
    expect(state.noteStatuses[0]).toBe('hit');
    expect(state.firstTryHits).toBe(1);
    expect(state.completed).toBe(false);
  });

  it('blocks advancement on wrong pitch until user corrects tuning', () => {
    const notes = [makeNote(0, 60), makeNote(1, 62)];
    let state = createNoteByNoteState(notes);
    let sawError = false;

    // Hold D4 (62) instead of C4 (60) for 250ms
    for (let i = 0; i < 10; i++) {
      const res = stepNoteByNote(
        state,
        {
          timestampMs: i * 25,
          midiFloat: 62.0,
          signalState: 'active',
          onsetDetected: i === 0,
        },
        DEFAULT_CFG,
      );
      state = res.state;
      if (res.event === 'note-error') sawError = true;
    }

    expect(sawError).toBe(true);
    expect(state.currentIndex).toBe(0); // Strictly blocked on note 0
    expect(state.noteStatuses[0]).toBe('active-error');
    expect(state.liveState).toBe('wrong');
    expect(state.totalErrors).toBe(1);

    // Now correct pitch to C4 (60) -> should unlock and advance
    for (let i = 10; i < 16; i++) {
      const res = stepNoteByNote(
        state,
        {
          timestampMs: i * 25,
          midiFloat: 60.0,
          signalState: 'active',
          onsetDetected: false,
        },
        DEFAULT_CFG,
      );
      state = res.state;
    }

    expect(state.currentIndex).toBe(1);
    expect(state.noteStatuses[0]).toBe('hit');
    expect(state.firstTryHits).toBe(0); // Required a retry
  });

  it('tolerates brief vocal vibrato excursions during hold confirmation', () => {
    const notes = [makeNote(0, 69), makeNote(1, 71)]; // A4 -> B4
    let state = createNoteByNoteState(notes);

    // 50ms in tune, 25ms slight vibrato spike (+35c), then 50ms back in tune -> hits!
    const frames = [69.0, 69.05, 69.35, 69.0, 69.02, 69.0];
    for (let i = 0; i < frames.length; i++) {
      const res = stepNoteByNote(
        state,
        {
          timestampMs: i * 25,
          midiFloat: frames[i],
          signalState: 'active',
          onsetDetected: i === 0,
        },
        DEFAULT_CFG,
      );
      state = res.state;
    }

    expect(state.currentIndex).toBe(1);
    expect(state.totalErrors).toBe(0);
  });

  it('prevents cascading repeated identical notes on a single hold while still confirming when sustained', () => {
    const notes = [makeNote(0, 64), makeNote(1, 64)]; // E4 -> E4 (like Ode to Joy)
    const cfg = { ...DEFAULT_CFG, repeatHoldCooldownMs: 200 };
    let state = createNoteByNoteState(notes);

    // 4 frames (100ms) -> confirms note 0 and starts repeat cooldown
    for (let i = 0; i < 4; i++) {
      state = stepNoteByNote(
        state,
        {
          timestampMs: i * 25,
          midiFloat: 64.0,
          signalState: 'active',
          onsetDetected: i === 0,
        },
        cfg,
      ).state;
    }

    expect(state.currentIndex).toBe(1);
    expect(state.completed).toBe(false);
    expect(state.noteStatuses[0]).toBe('hit');

    // Holding slightly longer (6 more frames = 150ms < 200ms cooldown) must NOT skip note 1
    for (let i = 4; i < 10; i++) {
      state = stepNoteByNote(
        state,
        {
          timestampMs: i * 25,
          midiFloat: 64.0,
          signalState: 'active',
          onsetDetected: false,
        },
        cfg,
      ).state;
    }
    expect(state.completed).toBe(false);
    expect(state.currentIndex).toBe(1);

    // Continuing on E4 past the cooldown + full holdConfirmMs confirms note 1 without stopping
    for (let i = 10; i < 16; i++) {
      state = stepNoteByNote(
        state,
        {
          timestampMs: i * 25,
          midiFloat: 64.0,
          signalState: 'active',
          onsetDetected: false,
        },
        cfg,
      ).state;
    }

    expect(state.completed).toBe(true);
    expect(state.noteStatuses[1]).toBe('hit');
    expect(state.firstTryHits).toBe(2);
  });

  it('supports octave transposition and any-octave matching', () => {
    const notes = [makeNote(0, 60)]; // Written C4
    let state = createNoteByNoteState(notes);

    // Sing C3 (48) with octaveShift = -1
    for (let i = 0; i < 5; i++) {
      state = stepNoteByNote(
        state,
        {
          timestampMs: i * 25,
          midiFloat: 48.0,
          signalState: 'active',
          onsetDetected: i === 0,
        },
        { ...DEFAULT_CFG, octaveShift: -1 },
      ).state;
    }
    expect(state.completed).toBe(true);

    // Sing C5 (72) with anyOctave = true
    let anyState = createNoteByNoteState(notes);
    for (let i = 0; i < 5; i++) {
      anyState = stepNoteByNote(
        anyState,
        {
          timestampMs: i * 25,
          midiFloat: 72.0,
          signalState: 'active',
          onsetDetected: i === 0,
        },
        { ...DEFAULT_CFG, anyOctave: true },
      ).state;
    }
    expect(anyState.completed).toBe(true);
  });

  it('supports note-by-note practice on an isolated passage slice and global index jump', () => {
    // Passage slice representing measures 3..4 (global note indices 8, 9, 10)
    const passageNotes = [makeNote(8, 60), makeNote(9, 62), makeNote(10, 64)];
    let state = createNoteByNoteState(passageNotes);

    // Hit global note 8
    for (let i = 0; i < 5; i++) {
      state = stepNoteByNote(
        state,
        {
          timestampMs: i * 25,
          midiFloat: 60.0,
          signalState: 'active',
          onsetDetected: i === 0,
        },
        DEFAULT_CFG,
      ).state;
    }
    expect(state.currentIndex).toBe(1);
    expect(state.noteStatuses[8]).toBe('hit');

    // Jump to global note 10 -> preserves hit status on global note 8
    const jumped = jumpNoteByGlobalIndex(state, 10);
    expect(jumped.currentIndex).toBe(2);
    expect(jumped.noteStatuses[8]).toBe('hit');
  });
});
