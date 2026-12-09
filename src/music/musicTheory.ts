import type { NotationMode } from '../audio/noteMath';
import type {
  ClefType,
  NoteDurationType,
  NoteStep,
  ScoreNote,
  ScoreRest,
  Song,
  SongTrack,
  TimeSignature,
} from './types';

const SHARP_SPELLING: ReadonlyArray<{ step: NoteStep; alter: -1 | 0 | 1 }> = [
  { step: 'C', alter: 0 },
  { step: 'C', alter: 1 },
  { step: 'D', alter: 0 },
  { step: 'D', alter: 1 },
  { step: 'E', alter: 0 },
  { step: 'F', alter: 0 },
  { step: 'F', alter: 1 },
  { step: 'G', alter: 0 },
  { step: 'G', alter: 1 },
  { step: 'A', alter: 0 },
  { step: 'A', alter: 1 },
  { step: 'B', alter: 0 },
];

const FLAT_SPELLING: ReadonlyArray<{ step: NoteStep; alter: -1 | 0 | 1 }> = [
  { step: 'C', alter: 0 },
  { step: 'D', alter: -1 },
  { step: 'D', alter: 0 },
  { step: 'E', alter: -1 },
  { step: 'E', alter: 0 },
  { step: 'F', alter: 0 },
  { step: 'G', alter: -1 },
  { step: 'G', alter: 0 },
  { step: 'A', alter: -1 },
  { step: 'A', alter: 0 },
  { step: 'B', alter: -1 },
  { step: 'B', alter: 0 },
];

const STEP_TO_SEMITONE: Record<NoteStep, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

export function pitchToMidi(
  step: NoteStep,
  alter: number,
  octave: number,
): number {
  return (octave + 1) * 12 + STEP_TO_SEMITONE[step] + alter;
}

export function midiToSpelling(
  midi: number,
  keySignatureFifths = 0,
): { step: NoteStep; alter: -1 | 0 | 1; octave: number } {
  const noteIndex = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const table = keySignatureFifths < 0 ? FLAT_SPELLING : SHARP_SPELLING;
  const entry = table[noteIndex];
  return { step: entry.step, alter: entry.alter, octave };
}

export function inferClef(notes: ReadonlyArray<{ midi: number }>): ClefType {
  if (notes.length === 0) return 'treble';
  const sorted = notes.map((n) => n.midi).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  // Median below A3 (57) reads much more cleanly on bass clef
  return median < 57 ? 'bass' : 'treble';
}

export function beatsPerMeasure(ts: TimeSignature): number {
  const safeBeats = ts.beats > 0 ? ts.beats : 4;
  const safeType = ts.beatType > 0 ? ts.beatType : 4;
  return safeBeats * (4 / safeType);
}

const DURATION_CANDIDATES: ReadonlyArray<{
  beats: number;
  durationType: NoteDurationType;
  dotted: boolean;
}> = [
  { beats: 4, durationType: 'whole', dotted: false },
  { beats: 3, durationType: 'half', dotted: true },
  { beats: 2, durationType: 'half', dotted: false },
  { beats: 1.5, durationType: 'quarter', dotted: true },
  { beats: 1, durationType: 'quarter', dotted: false },
  { beats: 0.75, durationType: 'eighth', dotted: true },
  { beats: 0.5, durationType: 'eighth', dotted: false },
  { beats: 0.25, durationType: 'sixteenth', dotted: false },
];

export function quantizeDurationToType(durationBeats: number): {
  durationType: NoteDurationType;
  dotted: boolean;
} {
  const clamped = Math.max(0.2, Math.min(4.5, durationBeats));
  let best = DURATION_CANDIDATES[4]; // quarter
  let bestDist = Infinity;

  for (const cand of DURATION_CANDIDATES) {
    const dist = Math.abs(clamped - cand.beats);
    if (dist < bestDist) {
      bestDist = dist;
      best = cand;
    }
  }

  return { durationType: best.durationType, dotted: best.dotted };
}

export function computeRestsFromNotes(
  notes: ReadonlyArray<ScoreNote>,
  ts: TimeSignature,
): ScoreRest[] {
  if (notes.length === 0) return [];
  const measureLen = beatsPerMeasure(ts);
  const rests: ScoreRest[] = [];
  let cursor = 0;

  for (const note of notes) {
    const gap = note.startBeat - cursor;
    if (gap >= 0.45) {
      // Split long gaps at measure boundaries so rests stay visually clean
      let gapStart = cursor;
      let remaining = gap;
      while (remaining >= 0.45) {
        const measureIdx = Math.floor(gapStart / measureLen);
        const beatInMeasure = gapStart - measureIdx * measureLen;
        const roomInMeasure = measureLen - beatInMeasure;
        const chunk = Math.min(remaining, roomInMeasure);
        if (chunk >= 0.45) {
          const { durationType, dotted } = quantizeDurationToType(chunk);
          rests.push({
            id: `r-${rests.length}`,
            measure: measureIdx + 1,
            beatInMeasure,
            startBeat: gapStart,
            durationBeats: chunk,
            durationType,
            dotted,
          });
        }
        gapStart += chunk;
        remaining -= chunk;
      }
    }
    cursor = Math.max(cursor, note.startBeat + note.durationBeats);
  }

  return rests;
}

const KEY_NAMES_LETTER: Record<number, string> = {
  [-7]: 'C♭ Major',
  [-6]: 'G♭ Major',
  [-5]: 'D♭ Major',
  [-4]: 'A♭ Major',
  [-3]: 'E♭ Major',
  [-2]: 'B♭ Major',
  [-1]: 'F Major',
  [0]: 'C Major',
  [1]: 'G Major',
  [2]: 'D Major',
  [3]: 'A Major',
  [4]: 'E Major',
  [5]: 'B Major',
  [6]: 'F♯ Major',
  [7]: 'C♯ Major',
};

const KEY_NAMES_SOLFEGE: Record<number, string> = {
  [-7]: 'Dó♭ Maior',
  [-6]: 'Sol♭ Maior',
  [-5]: 'Ré♭ Maior',
  [-4]: 'Lá♭ Maior',
  [-3]: 'Mi♭ Maior',
  [-2]: 'Si♭ Maior',
  [-1]: 'Fá Maior',
  [0]: 'Dó Maior',
  [1]: 'Sol Maior',
  [2]: 'Ré Maior',
  [3]: 'Lá Maior',
  [4]: 'Mi Maior',
  [5]: 'Si Maior',
  [6]: 'Fá♯ Maior',
  [7]: 'Dó♯ Maior',
};

export function formatKeySignatureName(
  fifths: number,
  notation: NotationMode,
): string {
  const clamped = Math.max(-7, Math.min(7, Math.round(fifths)));
  return notation === 'solfege'
    ? KEY_NAMES_SOLFEGE[clamped]
    : KEY_NAMES_LETTER[clamped];
}

export function getActiveTrack(song: Song): SongTrack {
  return (
    song.tracks.find((t) => t.id === song.activeTrackId) ?? song.tracks[0]
  );
}

export function formatNoteSpelling(
  step: NoteStep,
  alter: -1 | 0 | 1,
  octave: number,
  notation: NotationMode,
): string {
  const solfegeMap: Record<NoteStep, string> = {
    C: 'Dó',
    D: 'Ré',
    E: 'Mi',
    F: 'Fá',
    G: 'Sol',
    A: 'Lá',
    B: 'Si',
  };
  const base = notation === 'solfege' ? solfegeMap[step] : step;
  const acc = alter === 1 ? '♯' : alter === -1 ? '♭' : '';
  return `${base}${acc}${octave}`;
}
