import type { NoteVisualStatus } from '../components/SheetMusicView';
import { beatsPerMeasure } from '../music/musicTheory';
import type { ScoreNote, TimeSignature } from '../music/types';
import type { PracticeAudioSample } from './noteByNoteEngine';
import { evaluatePitchAgainstTarget } from './pitchMatch';

export type RhythmPhase = 'idle' | 'count-in' | 'running' | 'finished';

export type TimingVerdict = 'on-time' | 'early' | 'late' | 'missed';

export interface NoteRhythmEvaluation {
  noteIndex: number;
  measure: number;
  status: 'hit' | 'partial' | 'miss';
  badge?: string;
  pitchScore: number; // 0..100
  timingScore: number; // 0..100
  durationScore: number; // 0..100
  overallScore: number; // 0..100
  timingVerdict: TimingVerdict;
  onsetOffsetMs: number | null;
}

export interface RhythmSummary {
  overallScore: number;
  pitchScore: number;
  timingScore: number;
  durationScore: number;
  perfectCount: number;
  partialCount: number;
  missCount: number;
  weakMeasures: number[];
}

export interface RhythmConfig {
  bpm: number;
  timeSignature: TimeSignature;
  toleranceCents: number;
  octaveShift: number;
  anyOctave: boolean;
}

interface NoteAccumulator {
  note: ScoreNote;
  windowSamples: number;
  activeSamples: number;
  inTuneSamples: number;
  firstMatchBeat: number | null;
  lastMatchBeat: number | null;
  finalized: boolean;
}

export interface RhythmState {
  phase: RhythmPhase;
  notes: ScoreNote[];
  startBeat: number;
  endBeat: number;
  countInBeats: number;
  /** Beat origin timestamp (ms): when timestampMs === playOriginMs, currentBeat === startBeat. */
  playOriginMs: number;
  currentBeat: number;
  /** 1-based count-in beat number currently displayed (1..countInBeats), or null. */
  countInDisplayBeat: number | null;
  activeNoteIndex: number;
  accumulators: Record<number, NoteAccumulator>;
  evaluations: Record<number, NoteRhythmEvaluation>;
  noteStatuses: Record<number, NoteVisualStatus>;
  noteBadges: Record<number, string>;
  summary: RhythmSummary | null;
}

function clamp100(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function createIdleRhythmState(
  notes: ScoreNote[],
  timeSignature: TimeSignature,
): RhythmState {
  const startBeat = notes.length > 0 ? notes[0].startBeat : 0;
  const endBeat =
    notes.length > 0
      ? Math.max(...notes.map((n) => n.startBeat + n.durationBeats))
      : 0;
  const countInBeats = Math.max(1, Math.round(beatsPerMeasure(timeSignature)));

  return {
    phase: 'idle',
    notes,
    startBeat,
    endBeat,
    countInBeats,
    playOriginMs: 0,
    currentBeat: startBeat,
    countInDisplayBeat: null,
    activeNoteIndex: notes[0]?.index ?? -1,
    accumulators: {},
    evaluations: {},
    noteStatuses: {},
    noteBadges: {},
    summary: null,
  };
}

export function startRhythmRun(
  notes: ScoreNote[],
  timeSignature: TimeSignature,
  bpm: number,
  nowMs: number,
): RhythmState {
  const safeBpm = Math.max(30, Math.min(240, bpm));
  const msPerBeat = 60_000 / safeBpm;
  const startBeat = notes.length > 0 ? notes[0].startBeat : 0;
  const endBeat =
    notes.length > 0
      ? Math.max(...notes.map((n) => n.startBeat + n.durationBeats))
      : 0;
  const countInBeats = Math.max(1, Math.round(beatsPerMeasure(timeSignature)));
  const playOriginMs = nowMs + countInBeats * msPerBeat;

  const accumulators: Record<number, NoteAccumulator> = {};
  for (const n of notes) {
    accumulators[n.index] = {
      note: n,
      windowSamples: 0,
      activeSamples: 0,
      inTuneSamples: 0,
      firstMatchBeat: null,
      lastMatchBeat: null,
      finalized: false,
    };
  }

  return {
    phase: notes.length === 0 ? 'finished' : 'count-in',
    notes,
    startBeat,
    endBeat,
    countInBeats,
    playOriginMs,
    currentBeat: startBeat - countInBeats,
    countInDisplayBeat: 1,
    activeNoteIndex: notes[0]?.index ?? -1,
    accumulators,
    evaluations: {},
    noteStatuses: {},
    noteBadges: {},
    summary: null,
  };
}

function finalizeNote(
  acc: NoteAccumulator,
  msPerBeat: number,
): NoteRhythmEvaluation {
  const { note, activeSamples, inTuneSamples, firstMatchBeat, lastMatchBeat } =
    acc;

  if (inTuneSamples === 0 || firstMatchBeat === null || lastMatchBeat === null) {
    return {
      noteIndex: note.index,
      measure: note.measure,
      status: 'miss',
      badge: 'errou',
      pitchScore: 0,
      timingScore: 0,
      durationScore: 0,
      overallScore: 0,
      timingVerdict: 'missed',
      onsetOffsetMs: null,
    };
  }

  // Pitch score: proportion of vocal/instrument sound during this note that was in tune
  const pitchRatio = Math.min(1, inTuneSamples / Math.max(1, activeSamples));
  const pitchScore = clamp100(pitchRatio * 100);

  // Timing / Onset score
  const onsetOffsetMs = (firstMatchBeat - note.startBeat) * msPerBeat;
  const absOffsetMs = Math.abs(onsetOffsetMs);
  const timingToleranceMs = Math.max(130, Math.min(230, msPerBeat * 0.28));

  let timingVerdict: TimingVerdict = 'on-time';
  let timingScore = 100;
  if (absOffsetMs > timingToleranceMs) {
    timingVerdict = onsetOffsetMs < 0 ? 'early' : 'late';
    const excess = absOffsetMs - timingToleranceMs;
    timingScore = clamp100(100 - (excess / Math.max(150, timingToleranceMs)) * 65);
  }

  // Duration / Sustain coverage score (allows natural 22% release/breath tail)
  const sampleSpanBeats = Math.max(
    (inTuneSamples * 25) / msPerBeat,
    lastMatchBeat - firstMatchBeat + 25 / msPerBeat,
  );
  const targetSustainBeats = Math.max(0.15, note.durationBeats * 0.76);
  const durationRatio = Math.min(1, sampleSpanBeats / targetSustainBeats);
  const durationScore = clamp100(durationRatio * 100);

  const overallScore = clamp100(
    pitchScore * 0.5 + timingScore * 0.25 + durationScore * 0.25,
  );

  let status: 'hit' | 'partial' | 'miss';
  let badge: string | undefined;

  if (pitchScore < 35 || durationScore < 15) {
    status = 'miss';
    badge = pitchScore < 35 ? 'desafinada' : 'curta';
  } else if (
    pitchScore >= 65 &&
    timingVerdict === 'on-time' &&
    durationScore >= 60
  ) {
    status = 'hit';
  } else {
    status = 'partial';
    if (timingVerdict === 'early') badge = 'cedo';
    else if (timingVerdict === 'late') badge = 'tarde';
    else if (durationScore < 60) badge = 'curta';
    else badge = 'quase';
  }

  return {
    noteIndex: note.index,
    measure: note.measure,
    status,
    badge,
    pitchScore,
    timingScore,
    durationScore,
    overallScore,
    timingVerdict,
    onsetOffsetMs: Math.round(onsetOffsetMs),
  };
}

function buildSummary(
  notes: ScoreNote[],
  evaluations: Record<number, NoteRhythmEvaluation>,
): RhythmSummary {
  const list = notes
    .map((n) => evaluations[n.index])
    .filter((e): e is NoteRhythmEvaluation => Boolean(e));

  if (list.length === 0) {
    return {
      overallScore: 0,
      pitchScore: 0,
      timingScore: 0,
      durationScore: 0,
      perfectCount: 0,
      partialCount: 0,
      missCount: 0,
      weakMeasures: [],
    };
  }

  const avg = (sel: (e: NoteRhythmEvaluation) => number) =>
    clamp100(list.reduce((acc, e) => acc + sel(e), 0) / list.length);

  const perfectCount = list.filter((e) => e.status === 'hit').length;
  const partialCount = list.filter((e) => e.status === 'partial').length;
  const missCount = list.filter((e) => e.status === 'miss').length;

  // Identify measures with average score < 75 or at least one miss
  const byMeasure = new Map<number, NoteRhythmEvaluation[]>();
  for (const e of list) {
    const arr = byMeasure.get(e.measure) ?? [];
    arr.push(e);
    byMeasure.set(e.measure, arr);
  }

  const weakMeasures = Array.from(byMeasure.entries())
    .filter(([, arr]) => {
      const mAvg = arr.reduce((a, e) => a + e.overallScore, 0) / arr.length;
      return mAvg < 78 || arr.some((e) => e.status === 'miss');
    })
    .map(([m]) => m)
    .sort((a, b) => a - b);

  return {
    overallScore: avg((e) => e.overallScore),
    pitchScore: avg((e) => e.pitchScore),
    timingScore: avg((e) => e.timingScore),
    durationScore: avg((e) => e.durationScore),
    perfectCount,
    partialCount,
    missCount,
    weakMeasures,
  };
}

/**
 * Advances the rhythm clock & evaluates an optional audio frame at timestampMs.
 * Pure function returning updated RhythmState + whether run just finished.
 */
export function stepRhythmRun(
  prev: RhythmState,
  nowMs: number,
  config: RhythmConfig,
  sample?: PracticeAudioSample,
): { state: RhythmState; justFinished: boolean } {
  if (prev.phase === 'idle' || prev.phase === 'finished') {
    return { state: prev, justFinished: false };
  }

  const safeBpm = Math.max(30, Math.min(240, config.bpm));
  const msPerBeat = 60_000 / safeBpm;
  const currentBeat = prev.startBeat + (nowMs - prev.playOriginMs) / msPerBeat;

  const earlyWindowBeats = Math.min(0.35, 180 / msPerBeat);
  const finalizeLagBeats = Math.min(0.28, 130 / msPerBeat);

  // Clone mutable maps only when needed
  let accumulators = prev.accumulators;
  let evaluations = prev.evaluations;
  let noteStatuses = prev.noteStatuses;
  let noteBadges = prev.noteBadges;
  let mutatedAcc = false;
  let mutatedEval = false;

  const ensureAccClone = () => {
    if (!mutatedAcc) {
      accumulators = { ...prev.accumulators };
      mutatedAcc = true;
    }
  };

  const ensureEvalClone = () => {
    if (!mutatedEval) {
      evaluations = { ...prev.evaluations };
      noteStatuses = { ...prev.noteStatuses };
      noteBadges = { ...prev.noteBadges };
      mutatedEval = true;
    }
  };

  // Evaluate incoming audio sample against active (or slightly early) note
  if (sample && sample.signalState === 'active' && sample.midiFloat !== null) {
    const sampleBeat =
      prev.startBeat + (sample.timestampMs - prev.playOriginMs) / msPerBeat;

    for (const note of prev.notes) {
      const noteEnd = note.startBeat + note.durationBeats;
      const inMainWindow = sampleBeat >= note.startBeat && sampleBeat <= noteEnd;
      const inEarlyWindow =
        sampleBeat >= note.startBeat - earlyWindowBeats &&
        sampleBeat < note.startBeat;

      if (!inMainWindow && !inEarlyWindow) continue;

      const match = evaluatePitchAgainstTarget(sample.midiFloat, note.midi, {
        toleranceCents: config.toleranceCents,
        octaveShift: config.octaveShift,
        anyOctave: config.anyOctave,
      });

      const curAcc = accumulators[note.index];
      if (!curAcc || curAcc.finalized) continue;

      if (inMainWindow) {
        ensureAccClone();
        const nextAcc: NoteAccumulator = {
          ...curAcc,
          windowSamples: curAcc.windowSamples + 1,
          activeSamples: curAcc.activeSamples + 1,
          inTuneSamples: curAcc.inTuneSamples + (match.isMatch ? 1 : 0),
          firstMatchBeat:
            match.isMatch && curAcc.firstMatchBeat === null
              ? sampleBeat
              : curAcc.firstMatchBeat,
          lastMatchBeat: match.isMatch ? sampleBeat : curAcc.lastMatchBeat,
        };
        accumulators[note.index] = nextAcc;
      } else if (inEarlyWindow && match.isMatch) {
        // Early entrance matching upcoming note
        ensureAccClone();
        accumulators[note.index] = {
          ...curAcc,
          activeSamples: curAcc.activeSamples + 1,
          inTuneSamples: curAcc.inTuneSamples + 1,
          firstMatchBeat:
            curAcc.firstMatchBeat === null ? sampleBeat : curAcc.firstMatchBeat,
          lastMatchBeat: sampleBeat,
        };
      }
    }
  } else if (sample) {
    // Even during silence inside a note's window, count windowSamples so missed sustain lowers score
    const sampleBeat =
      prev.startBeat + (sample.timestampMs - prev.playOriginMs) / msPerBeat;
    for (const note of prev.notes) {
      const noteEnd = note.startBeat + note.durationBeats;
      if (sampleBeat >= note.startBeat && sampleBeat <= noteEnd) {
        const curAcc = accumulators[note.index];
        if (curAcc && !curAcc.finalized) {
          ensureAccClone();
          accumulators[note.index] = {
            ...curAcc,
            windowSamples: curAcc.windowSamples + 1,
          };
        }
      }
    }
  }

  // Finalize any notes whose evaluation window has passed
  for (const note of prev.notes) {
    const curAcc = accumulators[note.index];
    if (
      curAcc &&
      !curAcc.finalized &&
      currentBeat > note.startBeat + note.durationBeats + finalizeLagBeats
    ) {
      ensureAccClone();
      ensureEvalClone();
      accumulators[note.index] = { ...curAcc, finalized: true };
      const ev = finalizeNote(curAcc, msPerBeat);
      evaluations[note.index] = ev;
      noteStatuses[note.index] = ev.status;
      if (ev.badge) {
        noteBadges[note.index] = ev.badge;
      }
    }
  }

  // Check completion past the end of the final note
  const isFinished = currentBeat > prev.endBeat + finalizeLagBeats + 0.15;
  if (isFinished) {
    // Finalize any remaining notes
    for (const note of prev.notes) {
      const curAcc = accumulators[note.index];
      if (curAcc && !curAcc.finalized) {
        ensureAccClone();
        ensureEvalClone();
        accumulators[note.index] = { ...curAcc, finalized: true };
        const ev = finalizeNote(curAcc, msPerBeat);
        evaluations[note.index] = ev;
        noteStatuses[note.index] = ev.status;
        if (ev.badge) {
          noteBadges[note.index] = ev.badge;
        }
      }
    }

    const summary = buildSummary(prev.notes, evaluations);
    return {
      state: {
        ...prev,
        phase: 'finished',
        currentBeat: prev.endBeat,
        countInDisplayBeat: null,
        activeNoteIndex: prev.notes[prev.notes.length - 1]?.index ?? -1,
        accumulators,
        evaluations,
        noteStatuses,
        noteBadges,
        summary,
      },
      justFinished: true,
    };
  }

  // Count-in vs running phase
  if (currentBeat < prev.startBeat) {
    const elapsedCountInBeats = currentBeat - (prev.startBeat - prev.countInBeats);
    const beatNum = Math.max(
      1,
      Math.min(prev.countInBeats, Math.floor(elapsedCountInBeats) + 1),
    );
    return {
      state: {
        ...prev,
        phase: 'count-in',
        currentBeat,
        countInDisplayBeat: beatNum,
        activeNoteIndex: prev.notes[0]?.index ?? -1,
        accumulators,
        evaluations,
        noteStatuses,
        noteBadges,
      },
      justFinished: false,
    };
  }

  // Determine active target note under currentBeat
  let activeNoteIndex = prev.notes[prev.notes.length - 1]?.index ?? -1;
  for (const note of prev.notes) {
    if (currentBeat < note.startBeat + note.durationBeats) {
      activeNoteIndex = note.index;
      break;
    }
  }

  return {
    state: {
      ...prev,
      phase: 'running',
      currentBeat,
      countInDisplayBeat: null,
      activeNoteIndex,
      accumulators,
      evaluations,
      noteStatuses,
      noteBadges,
    },
    justFinished: false,
  };
}
