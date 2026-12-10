import type { TuningDirection } from '../audio/noteMath';
import type { SignalState } from '../audio/pitchSmoother';
import type { ScoreNote } from '../music/types';
import {
  evaluatePitchAgainstTarget,
  type PitchMatchResult,
} from './pitchMatch';

export interface PracticeAudioSample {
  timestampMs: number;
  midiFloat: number | null;
  signalState: SignalState;
  onsetDetected: boolean;
}

export interface NoteByNoteConfig {
  toleranceCents: number;
  holdConfirmMs: number;
  holdDropoutGraceMs: number;
  attackGraceMs: number;
  octaveShift: number;
  anyOctave: boolean;
}

export type NoteByNoteLiveState =
  | 'waiting'
  | 'rearticulate'
  | 'locking'
  | 'wrong'
  | 'completed';

export interface NoteByNoteState {
  notes: ScoreNote[];
  currentIndex: number;
  completed: boolean;
  awaitingRearticulation: boolean;
  sawPitchGapForRearticulation: boolean;
  holdAccumMs: number;
  holdDropoutMs: number;
  wrongAccumMs: number;
  wrongCountedForCurrentGesture: boolean;
  lastTimestampMs: number | null;
  currentNoteErrors: number;
  noteStatuses: Record<number, 'hit' | 'active-error'>;
  firstTryHits: number;
  totalErrors: number;
  liveState: NoteByNoteLiveState;
  lastMatch: PitchMatchResult | null;
  holdProgress: number;
}

export interface NoteByNoteStepResult {
  state: NoteByNoteState;
  event: 'none' | 'note-hit' | 'note-error' | 'completed';
}

export function createNoteByNoteState(
  notes: ScoreNote[],
  startIndex = 0,
): NoteByNoteState {
  const safeIndex =
    notes.length === 0
      ? 0
      : Math.max(0, Math.min(notes.length - 1, startIndex));

  return {
    notes,
    currentIndex: safeIndex,
    completed: notes.length === 0,
    awaitingRearticulation: false,
    sawPitchGapForRearticulation: false,
    holdAccumMs: 0,
    holdDropoutMs: 0,
    wrongAccumMs: 0,
    wrongCountedForCurrentGesture: false,
    lastTimestampMs: null,
    currentNoteErrors: 0,
    noteStatuses: {},
    firstTryHits: 0,
    totalErrors: 0,
    liveState: notes.length === 0 ? 'completed' : 'waiting',
    lastMatch: null,
    holdProgress: 0,
  };
}

export function jumpNoteByNote(
  state: NoteByNoteState,
  targetIndex: number,
): NoteByNoteState {
  if (state.notes.length === 0) return state;
  const idx = Math.max(0, Math.min(state.notes.length - 1, targetIndex));
  const targetGlobalIdx = state.notes[idx].index;
  const nextStatuses: Record<number, 'hit' | 'active-error'> = {};
  for (const [k, v] of Object.entries(state.noteStatuses)) {
    const num = Number(k);
    if (num < targetGlobalIdx && v === 'hit') {
      nextStatuses[num] = 'hit';
    }
  }
  return {
    ...state,
    currentIndex: idx,
    completed: false,
    awaitingRearticulation: false,
    sawPitchGapForRearticulation: false,
    holdAccumMs: 0,
    holdDropoutMs: 0,
    wrongAccumMs: 0,
    wrongCountedForCurrentGesture: false,
    currentNoteErrors: 0,
    noteStatuses: nextStatuses,
    liveState: 'waiting',
    lastMatch: null,
    holdProgress: 0,
  };
}

export function jumpNoteByGlobalIndex(
  state: NoteByNoteState,
  globalNoteIndex: number,
): NoteByNoteState {
  const localIdx = state.notes.findIndex((n) => n.index === globalNoteIndex);
  if (localIdx === -1) return state;
  return jumpNoteByNote(state, localIdx);
}

export function stepNoteByNote(
  prev: NoteByNoteState,
  sample: PracticeAudioSample,
  config: NoteByNoteConfig,
): NoteByNoteStepResult {
  if (prev.completed || prev.notes.length === 0) {
    return { state: prev, event: 'none' };
  }

  const dtMs =
    prev.lastTimestampMs === null
      ? 25
      : Math.max(0, Math.min(120, sample.timestampMs - prev.lastTimestampMs));

  const targetNote = prev.notes[prev.currentIndex];
  const isActiveSound =
    sample.signalState === 'active' && sample.midiFloat !== null;

  // Silence / breath handling
  if (!isActiveSound) {
    const nextHoldDropout = prev.holdDropoutMs + dtMs;
    const keepHold =
      prev.holdAccumMs > 0 && nextHoldDropout <= config.holdDropoutGraceMs;
    const nextHoldAccum = keepHold ? prev.holdAccumMs : 0;

    return {
      state: {
        ...prev,
        lastTimestampMs: sample.timestampMs,
        sawPitchGapForRearticulation: prev.awaitingRearticulation
          ? true
          : prev.sawPitchGapForRearticulation,
        holdAccumMs: nextHoldAccum,
        holdDropoutMs: keepHold ? nextHoldDropout : 0,
        wrongAccumMs: 0,
        wrongCountedForCurrentGesture: false,
        liveState: prev.awaitingRearticulation ? 'rearticulate' : 'waiting',
        lastMatch: null,
        holdProgress: Math.min(1, nextHoldAccum / Math.max(1, config.holdConfirmMs)),
      },
      event: 'none',
    };
  }

  const match = evaluatePitchAgainstTarget(
    sample.midiFloat!,
    targetNote.midi,
    {
      toleranceCents: config.toleranceCents,
      octaveShift: config.octaveShift,
      anyOctave: config.anyOctave,
    },
  );

  // If the new note has the exact same MIDI pitch as the one just completed,
  // wait for a fresh attack (silence gap, pitch departure, or RMS onset transient)
  // so a single sustained breath/pluck never skips two notes at once.
  if (prev.awaitingRearticulation) {
    const pitchLeftTarget = !match.isMatch && Math.abs(match.centsOff) > 65;
    const rearticulated =
      sample.onsetDetected ||
      prev.sawPitchGapForRearticulation ||
      pitchLeftTarget;

    if (!rearticulated) {
      return {
        state: {
          ...prev,
          lastTimestampMs: sample.timestampMs,
          liveState: 'rearticulate',
          lastMatch: match,
          holdProgress: 0,
        },
        event: 'none',
      };
    }
  }

  // Note matches within calibrated tolerance
  if (match.isMatch) {
    const nextHoldAccum = prev.holdAccumMs + dtMs;
    const holdProgress = Math.min(
      1,
      nextHoldAccum / Math.max(1, config.holdConfirmMs),
    );

    if (nextHoldAccum >= config.holdConfirmMs) {
      // Confirmed hit! Advance automatically to the next note
      const nextStatuses: Record<number, 'hit' | 'active-error'> = {
        ...prev.noteStatuses,
        [targetNote.index]: 'hit',
      };
      const isFirstTry = prev.currentNoteErrors === 0;
      const nextIndex = prev.currentIndex + 1;
      const isDone = nextIndex >= prev.notes.length;
      const nextNote = !isDone ? prev.notes[nextIndex] : null;
      const samePitchAsPrev = nextNote !== null && nextNote.midi === targetNote.midi;

      return {
        state: {
          ...prev,
          currentIndex: isDone ? prev.currentIndex : nextIndex,
          completed: isDone,
          awaitingRearticulation: samePitchAsPrev,
          sawPitchGapForRearticulation: false,
          holdAccumMs: 0,
          holdDropoutMs: 0,
          wrongAccumMs: 0,
          wrongCountedForCurrentGesture: false,
          lastTimestampMs: sample.timestampMs,
          currentNoteErrors: 0,
          noteStatuses: nextStatuses,
          firstTryHits: prev.firstTryHits + (isFirstTry ? 1 : 0),
          liveState: isDone
            ? 'completed'
            : samePitchAsPrev
              ? 'rearticulate'
              : 'waiting',
          lastMatch: match,
          holdProgress: isDone ? 1 : 0,
        },
        event: isDone ? 'completed' : 'note-hit',
      };
    }

    // Still filling confirmation hold
    const clearedStatuses = { ...prev.noteStatuses };
    if (clearedStatuses[targetNote.index] === 'active-error') {
      delete clearedStatuses[targetNote.index];
    }

    return {
      state: {
        ...prev,
        awaitingRearticulation: false,
        sawPitchGapForRearticulation: false,
        holdAccumMs: nextHoldAccum,
        holdDropoutMs: 0,
        wrongAccumMs: 0,
        wrongCountedForCurrentGesture: false,
        lastTimestampMs: sample.timestampMs,
        noteStatuses: clearedStatuses,
        liveState: 'locking',
        lastMatch: match,
        holdProgress,
      },
      event: 'none',
    };
  }

  // Pitch does not match target
  // Allow brief vibrato wobble inside an active hold before resetting hold progress
  const nextDropout = prev.holdDropoutMs + dtMs;
  const withinVibratoGrace =
    prev.holdAccumMs > 0 &&
    Math.abs(match.centsOff) <= config.toleranceCents * 1.8 &&
    nextDropout <= config.holdDropoutGraceMs;

  if (withinVibratoGrace) {
    return {
      state: {
        ...prev,
        awaitingRearticulation: false,
        holdDropoutMs: nextDropout,
        lastTimestampMs: sample.timestampMs,
        liveState: 'locking',
        lastMatch: match,
        holdProgress: Math.min(
          1,
          prev.holdAccumMs / Math.max(1, config.holdConfirmMs),
        ),
      },
      event: 'none',
    };
  }

  // Sustained wrong pitch -> block advancement and guide user to fix tuning
  const nextWrongAccum = prev.wrongAccumMs + dtMs;
  const isConfirmedError = nextWrongAccum >= config.attackGraceMs;
  let totalErrors = prev.totalErrors;
  let currentNoteErrors = prev.currentNoteErrors;
  let wrongCounted = prev.wrongCountedForCurrentGesture;
  let event: 'none' | 'note-error' = 'none';
  const nextStatuses = { ...prev.noteStatuses };

  if (isConfirmedError) {
    nextStatuses[targetNote.index] = 'active-error';
    if (!wrongCounted) {
      wrongCounted = true;
      totalErrors += 1;
      currentNoteErrors += 1;
      event = 'note-error';
    }
  }

  return {
    state: {
      ...prev,
      awaitingRearticulation: false,
      sawPitchGapForRearticulation: false,
      holdAccumMs: 0,
      holdDropoutMs: 0,
      wrongAccumMs: nextWrongAccum,
      wrongCountedForCurrentGesture: wrongCounted,
      lastTimestampMs: sample.timestampMs,
      currentNoteErrors,
      totalErrors,
      noteStatuses: nextStatuses,
      liveState: isConfirmedError ? 'wrong' : 'waiting',
      lastMatch: match,
      holdProgress: 0,
    },
    event,
  };
}

export function getLiveDirection(state: NoteByNoteState): TuningDirection | 'idle' {
  return state.lastMatch ? state.lastMatch.direction : 'idle';
}
