import type { TuningDirection } from '../audio/noteMath';
import type { MeasureRange, NoteVisualStatus } from '../components/SheetMusicView';
import type { ScoreNote } from '../music/types';
import type { PracticeAudioSample } from './noteByNoteEngine';
import {
  evaluatePitchAgainstTarget,
  type PitchMatchResult,
} from './pitchMatch';

export type ChunkSizeOption = number | 'all';

export interface SuggestedSection {
  id: string;
  label: string;
  range: MeasureRange;
}

export interface SectionConfig {
  toleranceCents: number;
  holdConfirmMs: number;
  /** Cooldown (ms) before a sustained note begins confirming a consecutive identical pitch (cleared immediately on silence or new onset). */
  repeatHoldCooldownMs?: number;
  holdDropoutGraceMs: number;
  attackGraceMs: number;
  /** Grace window after hitting a note so release tail of the previous pitch does not falsely reset the streak. */
  transitionTailGraceMs?: number;
  /** Brief visual feedback pause (ms) before resetting cursor to the start of the passage on mistake. */
  resetFeedbackMs?: number;
  octaveShift: number;
  anyOctave: boolean;
}

export type SectionLiveState =
  | 'waiting'
  | 'locking'
  | 'resetting'
  | 'passed';

export interface SectionErrorInfo {
  expectedNote: ScoreNote;
  detectedMidi: number;
  direction: TuningDirection;
}

export interface SectionPracticeState {
  range: MeasureRange;
  sectionKey: string;
  sectionNotes: ScoreNote[];
  position: number;
  passed: boolean;
  attempts: number;
  currentStreak: number;
  bestStreak: number;
  samePitchCooldownMs: number;
  previousCompletedMidi: number | null;
  transitionGraceUntilMs: number;
  resetResumeAtMs: number | null;
  holdAccumMs: number;
  holdDropoutMs: number;
  wrongAccumMs: number;
  lastTimestampMs: number | null;
  noteStatuses: Record<number, NoteVisualStatus>;
  liveState: SectionLiveState;
  lastMatch: PitchMatchResult | null;
  lastError: SectionErrorInfo | null;
  holdProgress: number;
}

export interface SectionStepResult {
  state: SectionPracticeState;
  event: 'none' | 'note-hit' | 'sequence-reset' | 'section-passed';
}

export function formatSectionKey(range: MeasureRange): string {
  const extra = Math.max(0, Math.round(range.extraEndNotes ?? 0));
  return extra > 0
    ? `${range.startMeasure}-${range.endMeasure}+${extra}`
    : `${range.startMeasure}-${range.endMeasure}`;
}

export function formatPassageLabel(
  range: MeasureRange,
  totalMeasures: number,
): string {
  if (range.startMeasure <= 1 && range.endMeasure >= totalMeasures) {
    return 'Música inteira';
  }
  const base =
    range.startMeasure === range.endMeasure
      ? `Comp. ${range.startMeasure}`
      : `Comp. ${range.startMeasure}–${range.endMeasure}`;
  const extra = Math.max(0, Math.round(range.extraEndNotes ?? 0));
  if (extra > 0) {
    return `${base} (+${extra} ${extra === 1 ? 'nota' : 'notas'})`;
  }
  return base;
}

/**
 * Advances to the next contiguous passage preserving the exact measure span of the current block.
 * When `allNotes` is provided, automatically skips rest-only interludes so the user lands
 * directly on the next block containing notes.
 */
export function getNextPassageRange(
  current: MeasureRange,
  totalMeasures: number,
  allNotes?: ScoreNote[],
): MeasureRange | null {
  const safeTotal = Math.max(1, totalMeasures);
  const start = Math.max(1, Math.min(safeTotal, Math.min(current.startMeasure, current.endMeasure)));
  const end = Math.max(1, Math.min(safeTotal, Math.max(current.startMeasure, current.endMeasure)));

  if (end >= safeTotal) return null;

  const span = Math.max(1, end - start + 1);
  let nextStart = end + 1;

  if (allNotes && allNotes.length > 0) {
    const nextNoteAfterCurrent = allNotes.find((n) => n.measure >= nextStart);
    if (!nextNoteAfterCurrent) return null;
    if (nextNoteAfterCurrent.measure > nextStart + span - 1) {
      nextStart = nextNoteAfterCurrent.measure;
    }
  }

  const nextEnd = Math.min(safeTotal, nextStart + span - 1);
  return { startMeasure: nextStart, endMeasure: nextEnd, extraEndNotes: 0 };
}

/**
 * Finds the first playable (non-empty) passage range for a given chunkSize,
 * starting at or after `preferredStartMeasure`, falling back to the first note in the song.
 */
export function findFirstNonEmptyRange(
  allNotes: ScoreNote[],
  totalMeasures: number,
  chunkSize: ChunkSizeOption,
  preferredStartMeasure = 1,
): MeasureRange {
  const safeTotal = Math.max(1, totalMeasures);
  if (allNotes.length === 0 || chunkSize === 'all' || chunkSize >= safeTotal) {
    return { startMeasure: 1, endMeasure: safeTotal };
  }

  const sections = buildSuggestedSections(safeTotal, chunkSize);
  // 1. Prefer the chunk containing preferredStartMeasure if it has notes
  const containing = sections.find(
    (s) =>
      preferredStartMeasure >= s.range.startMeasure &&
      preferredStartMeasure <= s.range.endMeasure &&
      extractSectionNotes(allNotes, s.range).length > 0,
  );
  if (containing) return containing.range;

  // 2. Otherwise jump to the next chunk at/after preferredStartMeasure that has notes
  const nextNonEmpty = sections.find(
    (s) =>
      s.range.endMeasure >= preferredStartMeasure &&
      extractSectionNotes(allNotes, s.range).length > 0,
  );
  if (nextNonEmpty) return nextNonEmpty.range;

  // 3. Fallback to the very first chunk in the song that contains notes
  const firstNonEmpty = sections.find(
    (s) => extractSectionNotes(allNotes, s.range).length > 0,
  );
  if (firstNonEmpty) return firstNonEmpty.range;

  return { startMeasure: 1, endMeasure: safeTotal };
}

export function buildSuggestedSections(
  totalMeasures: number,
  chunkSize: ChunkSizeOption = 2,
  allNotes?: ScoreNote[],
): SuggestedSection[] {
  const safeTotal = Math.max(1, totalMeasures);

  if (chunkSize === 'all' || safeTotal <= 1 || chunkSize >= safeTotal) {
    const range: MeasureRange = { startMeasure: 1, endMeasure: safeTotal };
    return [
      {
        id: formatSectionKey(range),
        label: safeTotal === 1 ? 'Comp. 1' : `Inteira (1–${safeTotal})`,
        range,
      },
    ];
  }

  const step = Math.max(1, Math.round(chunkSize));
  const result: SuggestedSection[] = [];

  for (let start = 1; start <= safeTotal; start += step) {
    const end = Math.min(safeTotal, start + step - 1);
    const range: MeasureRange = { startMeasure: start, endMeasure: end };
    if (allNotes && allNotes.length > 0) {
      if (extractSectionNotes(allNotes, range).length === 0) continue;
    }
    result.push({
      id: formatSectionKey(range),
      label: start === end ? `Comp. ${start}` : `Comp. ${start}–${end}`,
      range,
    });
  }

  if (result.length === 0) {
    const range: MeasureRange = { startMeasure: 1, endMeasure: safeTotal };
    return [
      {
        id: formatSectionKey(range),
        label: safeTotal === 1 ? 'Comp. 1' : `Inteira (1–${safeTotal})`,
        range,
      },
    ];
  }

  return result;
}

export interface NoteWindow {
  /** 0-based inclusive start index inside track.notes */
  startIndex: number;
  /** Number of notes in this drill window (e.g. 2 for interval drill, 3, 4, 6, 8...) */
  count: number;
}

export interface SuggestedNoteWindow {
  id: string;
  label: string;
  window: NoteWindow;
}

export function normalizeNoteWindow(
  window: NoteWindow,
  totalNotes: number,
): NoteWindow {
  if (totalNotes <= 0) return { startIndex: 0, count: Math.max(1, Math.round(window.count)) };
  const safeCount = Math.max(1, Math.min(totalNotes, Math.round(window.count)));
  const safeStart = Math.max(0, Math.min(totalNotes - 1, Math.round(window.startIndex)));
  return { startIndex: safeStart, count: safeCount };
}

export function extractNoteWindow(
  allNotes: ScoreNote[],
  window: NoteWindow,
): ScoreNote[] {
  if (allNotes.length === 0) return [];
  const norm = normalizeNoteWindow(window, allNotes.length);
  return allNotes.slice(norm.startIndex, norm.startIndex + norm.count);
}

export function formatNoteWindowLabel(
  window: NoteWindow,
  totalNotes: number,
): string {
  if (totalNotes <= 0) return '0 notas';
  const norm = normalizeNoteWindow(window, totalNotes);
  const startNum = norm.startIndex + 1;
  const endNum = Math.min(totalNotes, norm.startIndex + norm.count);
  if (startNum === endNum) return `Nota ${startNum}`;
  return `Notas ${startNum}–${endNum}`;
}

export function getNextNoteWindow(
  current: NoteWindow,
  totalNotes: number,
): NoteWindow | null {
  if (totalNotes <= 0) return null;
  const norm = normalizeNoteWindow(current, totalNotes);
  const nextStart = norm.startIndex + norm.count;
  if (nextStart >= totalNotes) return null;
  return { startIndex: nextStart, count: norm.count };
}

export function getPrevNoteWindow(
  current: NoteWindow,
  totalNotes: number,
): NoteWindow | null {
  if (totalNotes <= 0) return null;
  const norm = normalizeNoteWindow(current, totalNotes);
  if (norm.startIndex <= 0) return null;
  return {
    startIndex: Math.max(0, norm.startIndex - norm.count),
    count: norm.count,
  };
}

export function buildNoteWindowOptions(
  totalNotes: number,
  count: number,
): SuggestedNoteWindow[] {
  if (totalNotes <= 0) return [];
  const step = Math.max(1, Math.min(totalNotes, Math.round(count)));
  const result: SuggestedNoteWindow[] = [];
  for (let start = 0; start < totalNotes; start += step) {
    const end = Math.min(totalNotes, start + step);
    const w: NoteWindow = { startIndex: start, count: step };
    result.push({
      id: `n-${start}-${end - 1}`,
      label: start + 1 === end ? `Nota ${start + 1}` : `Notas ${start + 1}–${end}`,
      window: w,
    });
  }
  return result;
}

/**
 * Moves to the previous contiguous passage preserving the exact measure span of the current block.
 * When `allNotes` is provided, skips empty rest-only interludes backwards.
 */
export function getPrevPassageRange(
  current: MeasureRange,
  totalMeasures: number,
  allNotes?: ScoreNote[],
): MeasureRange | null {
  const safeTotal = Math.max(1, totalMeasures);
  const start = Math.max(1, Math.min(safeTotal, Math.min(current.startMeasure, current.endMeasure)));
  const end = Math.max(1, Math.min(safeTotal, Math.max(current.startMeasure, current.endMeasure)));

  if (start <= 1) return null;

  const span = Math.max(1, end - start + 1);
  let prevEnd = start - 1;

  if (allNotes && allNotes.length > 0) {
    let lastNoteBefore: ScoreNote | null = null;
    for (let i = allNotes.length - 1; i >= 0; i--) {
      if (allNotes[i].measure <= prevEnd) {
        lastNoteBefore = allNotes[i];
        break;
      }
    }
    if (!lastNoteBefore) return null;
    if (lastNoteBefore.measure < Math.max(1, prevEnd - span + 1)) {
      prevEnd = lastNoteBefore.measure;
    }
  }

  const prevStart = Math.max(1, prevEnd - span + 1);
  return { startMeasure: prevStart, endMeasure: prevEnd, extraEndNotes: 0 };
}

export function extractSectionNotes(
  allNotes: ScoreNote[],
  range: MeasureRange,
): ScoreNote[] {
  const start = Math.min(range.startMeasure, range.endMeasure);
  const end = Math.max(range.startMeasure, range.endMeasure);
  const extra = Math.max(0, Math.round(range.extraEndNotes ?? 0));

  let firstIdx = -1;
  let lastIdx = -1;
  for (let i = 0; i < allNotes.length; i++) {
    const m = allNotes[i].measure;
    if (m >= start && m <= end) {
      if (firstIdx === -1) firstIdx = i;
      lastIdx = i;
    }
  }

  if (firstIdx === -1) return [];
  const sliceEnd = Math.min(allNotes.length, lastIdx + 1 + extra);
  return allNotes.slice(firstIdx, sliceEnd);
}

export function createSectionPracticeStateFromNotes(
  sectionNotes: ScoreNote[],
  sectionKey: string,
  range: MeasureRange,
): SectionPracticeState {
  return {
    range,
    sectionKey,
    sectionNotes,
    position: 0,
    passed: sectionNotes.length === 0,
    attempts: 1,
    currentStreak: 0,
    bestStreak: 0,
    samePitchCooldownMs: 0,
    previousCompletedMidi: null,
    transitionGraceUntilMs: 0,
    resetResumeAtMs: null,
    holdAccumMs: 0,
    holdDropoutMs: 0,
    wrongAccumMs: 0,
    lastTimestampMs: null,
    noteStatuses: {},
    liveState: sectionNotes.length === 0 ? 'passed' : 'waiting',
    lastMatch: null,
    lastError: null,
    holdProgress: 0,
  };
}

export function createSectionPracticeState(
  allNotes: ScoreNote[],
  range: MeasureRange,
): SectionPracticeState {
  const extra = Math.max(0, Math.round(range.extraEndNotes ?? 0));
  const normalized: MeasureRange = {
    startMeasure: Math.min(range.startMeasure, range.endMeasure),
    endMeasure: Math.max(range.startMeasure, range.endMeasure),
    ...(extra > 0 ? { extraEndNotes: extra } : {}),
  };
  const sectionNotes = extractSectionNotes(allNotes, normalized);
  return createSectionPracticeStateFromNotes(
    sectionNotes,
    formatSectionKey(normalized),
    normalized,
  );
}

export function stepSectionPractice(
  prev: SectionPracticeState,
  sample: PracticeAudioSample,
  config: SectionConfig,
): SectionStepResult {
  if (prev.passed || prev.sectionNotes.length === 0) {
    return { state: prev, event: 'none' };
  }

  const dtMs =
    prev.lastTimestampMs === null
      ? 25
      : Math.max(0, Math.min(120, sample.timestampMs - prev.lastTimestampMs));

  const transitionTailGraceMs = config.transitionTailGraceMs ?? 420;
  const resetFeedbackMs = config.resetFeedbackMs ?? 700;

  // Handle brief cooldown after a sequence-breaking mistake so user sees what went wrong
  if (prev.resetResumeAtMs !== null) {
    if (sample.timestampMs < prev.resetResumeAtMs) {
      return {
        state: {
          ...prev,
          lastTimestampMs: sample.timestampMs,
        },
        event: 'none',
      };
    }

    // Cooldown complete: cleanly start next attempt from note 0 of the passage
    return {
      state: {
        ...prev,
        position: 0,
        currentStreak: 0,
        samePitchCooldownMs: 0,
        previousCompletedMidi: null,
        transitionGraceUntilMs: 0,
        resetResumeAtMs: null,
        holdAccumMs: 0,
        holdDropoutMs: 0,
        wrongAccumMs: 0,
        lastTimestampMs: sample.timestampMs,
        noteStatuses: {},
        liveState: 'waiting',
        lastMatch: null,
        holdProgress: 0,
      },
      event: 'none',
    };
  }

  const targetNote = prev.sectionNotes[prev.position];
  const isActiveSound =
    sample.signalState === 'active' && sample.midiFloat !== null;

  if (!isActiveSound) {
    const nextHoldDropout = prev.holdDropoutMs + dtMs;
    const keepHold =
      prev.holdAccumMs > 0 && nextHoldDropout <= config.holdDropoutGraceMs;
    const nextHoldAccum = keepHold ? prev.holdAccumMs : 0;

    return {
      state: {
        ...prev,
        lastTimestampMs: sample.timestampMs,
        samePitchCooldownMs: 0,
        previousCompletedMidi: null,
        holdAccumMs: nextHoldAccum,
        holdDropoutMs: keepHold ? nextHoldDropout : 0,
        wrongAccumMs: 0,
        liveState: 'waiting',
        lastMatch: null,
        holdProgress: Math.min(
          1,
          nextHoldAccum / Math.max(1, config.holdConfirmMs),
        ),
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

  // Target pitch matched!
  if (match.isMatch) {
    // Brief cooldown after hitting an identical pitch so sustaining one note
    // doesn't immediately cascade through all consecutive repeated notes.
    if (prev.samePitchCooldownMs > 0 && !sample.onsetDetected) {
      const remainingCooldown = Math.max(0, prev.samePitchCooldownMs - dtMs);
      if (remainingCooldown > 0) {
        return {
          state: {
            ...prev,
            samePitchCooldownMs: remainingCooldown,
            lastTimestampMs: sample.timestampMs,
            liveState: 'waiting',
            lastMatch: match,
            holdProgress: 0,
          },
          event: 'none',
        };
      }
    }

    const nextHoldAccum = prev.holdAccumMs + dtMs;
    const holdProgress = Math.min(
      1,
      nextHoldAccum / Math.max(1, config.holdConfirmMs),
    );

    if (nextHoldAccum >= config.holdConfirmMs) {
      const nextStatuses: Record<number, NoteVisualStatus> = {
        ...prev.noteStatuses,
        [targetNote.index]: 'hit',
      };
      const nextPos = prev.position + 1;
      const nextStreak = prev.currentStreak + 1;
      const bestStreak = Math.max(prev.bestStreak, nextStreak);
      const isPassed = nextPos >= prev.sectionNotes.length;
      const nextNote = !isPassed ? prev.sectionNotes[nextPos] : null;
      const samePitchAsPrev =
        nextNote !== null && nextNote.midi === targetNote.midi;
      const repeatCooldown = config.repeatHoldCooldownMs ?? 320;

      return {
        state: {
          ...prev,
          position: isPassed ? prev.position : nextPos,
          passed: isPassed,
          currentStreak: nextStreak,
          bestStreak,
          samePitchCooldownMs: samePitchAsPrev ? repeatCooldown : 0,
          previousCompletedMidi: targetNote.midi,
          transitionGraceUntilMs: sample.timestampMs + transitionTailGraceMs,
          holdAccumMs: 0,
          holdDropoutMs: 0,
          wrongAccumMs: 0,
          lastTimestampMs: sample.timestampMs,
          noteStatuses: nextStatuses,
          liveState: isPassed ? 'passed' : 'waiting',
          lastMatch: match,
          lastError: null,
          holdProgress: isPassed ? 1 : 0,
        },
        event: isPassed ? 'section-passed' : 'note-hit',
      };
    }

    return {
      state: {
        ...prev,
        samePitchCooldownMs: 0,
        previousCompletedMidi: null,
        holdAccumMs: nextHoldAccum,
        holdDropoutMs: 0,
        wrongAccumMs: 0,
        lastTimestampMs: sample.timestampMs,
        liveState: 'locking',
        lastMatch: match,
        holdProgress,
      },
      event: 'none',
    };
  }

  // Ignore the lingering release tail of the previously completed note while transitioning
  if (
    prev.previousCompletedMidi !== null &&
    sample.timestampMs <= prev.transitionGraceUntilMs
  ) {
    const stillOnPrevNote = evaluatePitchAgainstTarget(
      sample.midiFloat!,
      prev.previousCompletedMidi,
      {
        toleranceCents: Math.max(config.toleranceCents, 35),
        octaveShift: config.octaveShift,
        anyOctave: config.anyOctave,
      },
    ).isMatch;

    if (stillOnPrevNote) {
      return {
        state: {
          ...prev,
          lastTimestampMs: sample.timestampMs,
          liveState: 'waiting',
          lastMatch: match,
          holdProgress: 0,
        },
        event: 'none',
      };
    }
  }

  // Brief vibrato tolerance during an active hold
  const nextDropout = prev.holdDropoutMs + dtMs;
  if (
    prev.holdAccumMs > 0 &&
    Math.abs(match.centsOff) <= config.toleranceCents * 1.8 &&
    nextDropout <= config.holdDropoutGraceMs
  ) {
    return {
      state: {
        ...prev,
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

  // Wrong pitch sustained beyond attack grace -> breaks sequential consistency and resets passage!
  const nextWrongAccum = prev.wrongAccumMs + dtMs;
  const sectionAttackGrace = Math.round(config.attackGraceMs * 1.15);

  if (nextWrongAccum >= sectionAttackGrace) {
    const nextStatuses: Record<number, NoteVisualStatus> = {
      ...prev.noteStatuses,
      [targetNote.index]: 'active-error',
    };

    return {
      state: {
        ...prev,
        attempts: prev.attempts + 1,
        samePitchCooldownMs: 0,
        previousCompletedMidi: null,
        resetResumeAtMs: sample.timestampMs + resetFeedbackMs,
        holdAccumMs: 0,
        holdDropoutMs: 0,
        wrongAccumMs: 0,
        lastTimestampMs: sample.timestampMs,
        noteStatuses: nextStatuses,
        liveState: 'resetting',
        lastMatch: match,
        lastError: {
          expectedNote: targetNote,
          detectedMidi: match.detectedMidi,
          direction: match.direction,
        },
        holdProgress: 0,
      },
      event: 'sequence-reset',
    };
  }

  return {
    state: {
      ...prev,
      samePitchCooldownMs: 0,
      holdAccumMs: 0,
      holdDropoutMs: 0,
      wrongAccumMs: nextWrongAccum,
      lastTimestampMs: sample.timestampMs,
      liveState: 'waiting',
      lastMatch: match,
      holdProgress: 0,
    },
    event: 'none',
  };
}
