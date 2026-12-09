import { beatsPerMeasure } from './musicTheory';
import type {
  ClefType,
  NoteStep,
  ScoreNote,
  ScoreRest,
  Song,
  SongTrack,
} from './types';

export const STAFF_LINE_SPACING = 12;
export const STAFF_HALF_STEP = STAFF_LINE_SPACING / 2;
export const STAFF_TOP_Y = 74;
export const STAFF_BOTTOM_Y = STAFF_TOP_Y + STAFF_LINE_SPACING * 4; // 122
export const STAFF_MIDDLE_Y = STAFF_TOP_Y + STAFF_LINE_SPACING * 2; // 98
export const SHEET_HEIGHT = 224;

const STEP_INDEX: Record<NoteStep, number> = {
  C: 0,
  D: 1,
  E: 2,
  F: 3,
  G: 4,
  A: 5,
  B: 6,
};

// Bottom line diatonic index (octave * 7 + stepIndex):
// Treble bottom line = E4 (4*7 + 2 = 30), Bass bottom line = G2 (2*7 + 4 = 18)
const TREBLE_BOTTOM_DIATONIC = 4 * 7 + 2;
const BASS_BOTTOM_DIATONIC = 2 * 7 + 4;

// Standard key signature staff offsets (0 = bottom line .. 8 = top line)
const SHARP_OFFSETS_TREBLE = [8, 5, 9, 6, 3, 7, 4]; // F5 C5 G5 D5 A4 E5 B4
const SHARP_OFFSETS_BASS = [6, 3, 7, 4, 1, 5, 2]; // F3 C3 G3 D3 A2 E3 B2
const FLAT_OFFSETS_TREBLE = [4, 7, 3, 6, 2, 5, 1]; // B4 E5 A4 D5 G4 C5 F4
const FLAT_OFFSETS_BASS = [2, 5, 1, 4, 0, 3, -1]; // B2 E3 A2 D3 G2 C3 F2

const SHARP_STEPS: NoteStep[] = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const FLAT_STEPS: NoteStep[] = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];

// Approximate chromatic MIDI pitch of each diatonic degree within an octave
const SEMITONE_TO_DIATONIC_FLOAT = [
  0, // C
  0.5, // C#
  1, // D
  1.5, // D#
  2, // E
  3, // F
  3.5, // F#
  4, // G
  4.5, // G#
  5, // A
  5.5, // A#
  6, // B
];

export interface KeySigGlyph {
  symbol: '♯' | '♭';
  x: number;
  y: number;
}

export interface LayoutNote {
  note: ScoreNote;
  x: number;
  y: number;
  staffOffset: number;
  stemDirection: 'up' | 'down';
  ledgerLinesY: number[];
  accidental: '♯' | '♭' | '♮' | null;
}

export interface LayoutRest {
  rest: ScoreRest;
  x: number;
  y: number;
}

export interface LayoutMeasure {
  measureNumber: number;
  startX: number;
  endX: number;
  startBeat: number;
  endBeat: number;
}

export interface SheetLayout {
  clef: ClefType;
  headerWidth: number;
  clefX: number;
  keySigGlyphs: KeySigGlyph[];
  timeSigX: number;
  measures: LayoutMeasure[];
  notes: LayoutNote[];
  rests: LayoutRest[];
  totalWidth: number;
  height: number;
}

export function diatonicIndex(step: NoteStep, octave: number): number {
  return octave * 7 + STEP_INDEX[step];
}

export function noteToStaffOffset(
  step: NoteStep,
  octave: number,
  clef: ClefType,
): number {
  const base =
    clef === 'bass' ? BASS_BOTTOM_DIATONIC : TREBLE_BOTTOM_DIATONIC;
  return diatonicIndex(step, octave) - base;
}

export function staffOffsetToY(staffOffset: number): number {
  return STAFF_BOTTOM_Y - staffOffset * STAFF_HALF_STEP;
}

/**
 * Projects any continuous MIDI pitch (from the real-time microphone detector)
 * smoothly onto the vertical staff coordinate space.
 */
export function midiFloatToStaffY(midiFloat: number, clef: ClefType): number {
  const octave = Math.floor(midiFloat / 12) - 1;
  const semitoneFloat = ((midiFloat % 12) + 12) % 12;
  const lowIdx = Math.floor(semitoneFloat);
  const frac = semitoneFloat - lowIdx;
  const highIdx = (lowIdx + 1) % 12;

  const lowDia = SEMITONE_TO_DIATONIC_FLOAT[lowIdx];
  const highDia =
    highIdx === 0 ? 7 : SEMITONE_TO_DIATONIC_FLOAT[highIdx];
  const diaFloat = octave * 7 + lowDia + frac * (highDia - lowDia);

  const base =
    clef === 'bass' ? BASS_BOTTOM_DIATONIC : TREBLE_BOTTOM_DIATONIC;
  const staffOffset = diaFloat - base;
  // Clamp visually inside SVG bounds so extreme noise never disappears off-canvas
  const rawY = staffOffsetToY(staffOffset);
  return Math.max(18, Math.min(SHEET_HEIGHT - 22, rawY));
}

export function computeLedgerLinesY(staffOffset: number): number[] {
  const ys: number[] = [];
  if (staffOffset <= -2) {
    for (let pos = -2; pos >= staffOffset; pos -= 2) {
      ys.push(staffOffsetToY(pos));
    }
  } else if (staffOffset >= 10) {
    for (let pos = 10; pos <= staffOffset; pos += 2) {
      ys.push(staffOffsetToY(pos));
    }
  }
  return ys;
}

function getKeyDefaultAlterMap(fifths: number): Record<NoteStep, -1 | 0 | 1> {
  const map: Record<NoteStep, -1 | 0 | 1> = {
    C: 0,
    D: 0,
    E: 0,
    F: 0,
    G: 0,
    A: 0,
    B: 0,
  };
  if (fifths > 0) {
    for (let i = 0; i < Math.min(7, fifths); i++) {
      map[SHARP_STEPS[i]] = 1;
    }
  } else if (fifths < 0) {
    for (let i = 0; i < Math.min(7, Math.abs(fifths)); i++) {
      map[FLAT_STEPS[i]] = -1;
    }
  }
  return map;
}

export function buildSheetLayout(song: Song, track: SongTrack): SheetLayout {
  const clef = track.clef;
  const fifths = Math.max(-7, Math.min(7, Math.round(song.keySignatureFifths)));
  const clefX = 22;

  // Build key signature glyphs
  const keySigGlyphs: KeySigGlyph[] = [];
  const keyStartX = 62;
  const keyStepX = 11;
  if (fifths > 0) {
    const offsets =
      clef === 'bass' ? SHARP_OFFSETS_BASS : SHARP_OFFSETS_TREBLE;
    for (let i = 0; i < fifths; i++) {
      keySigGlyphs.push({
        symbol: '♯',
        x: keyStartX + i * keyStepX,
        y: staffOffsetToY(offsets[i]),
      });
    }
  } else if (fifths < 0) {
    const offsets = clef === 'bass' ? FLAT_OFFSETS_BASS : FLAT_OFFSETS_TREBLE;
    for (let i = 0; i < Math.abs(fifths); i++) {
      keySigGlyphs.push({
        symbol: '♭',
        x: keyStartX + i * keyStepX,
        y: staffOffsetToY(offsets[i]),
      });
    }
  }

  const timeSigX =
    keyStartX + (keySigGlyphs.length > 0 ? keySigGlyphs.length * keyStepX + 12 : 4);
  const headerWidth = timeSigX + 34;

  const measureBeats = beatsPerMeasure(song.timeSignature);
  const totalMeasures = Math.max(1, song.totalMeasures);

  // Group notes and rests by 1-based measure
  const notesByMeasure = new Map<number, ScoreNote[]>();
  const restsByMeasure = new Map<number, ScoreRest[]>();

  for (const n of track.notes) {
    const list = notesByMeasure.get(n.measure) ?? [];
    list.push(n);
    notesByMeasure.set(n.measure, list);
  }
  for (const r of track.rests) {
    const list = restsByMeasure.get(r.measure) ?? [];
    list.push(r);
    restsByMeasure.set(r.measure, list);
  }

  const keyDefaults = getKeyDefaultAlterMap(fifths);
  const measures: LayoutMeasure[] = [];
  const layoutNotes: LayoutNote[] = [];
  const layoutRests: LayoutRest[] = [];

  const MIN_EVENT_GAP = 48;
  const MEASURE_PAD_LEFT = 24;
  const MEASURE_PAD_RIGHT = 24;
  const PX_PER_BEAT_BASE = 62;

  let cursorX = headerWidth;

  for (let m = 1; m <= totalMeasures; m++) {
    const mNotes = (notesByMeasure.get(m) ?? []).sort(
      (a, b) => a.beatInMeasure - b.beatInMeasure,
    );
    const mRests = (restsByMeasure.get(m) ?? []).sort(
      (a, b) => a.beatInMeasure - b.beatInMeasure,
    );

    const events: Array<{
      kind: 'note' | 'rest';
      beat: number;
      note?: ScoreNote;
      rest?: ScoreRest;
    }> = [
      ...mNotes.map((note) => ({
        kind: 'note' as const,
        beat: note.beatInMeasure,
        note,
      })),
      ...mRests.map((rest) => ({
        kind: 'rest' as const,
        beat: rest.beatInMeasure,
        rest,
      })),
    ].sort((a, b) => a.beat - b.beat);

    const startX = cursorX;
    const minBeatWidth = measureBeats * PX_PER_BEAT_BASE;
    const minEventWidth =
      events.length > 0
        ? MEASURE_PAD_LEFT +
          (events.length - 1) * MIN_EVENT_GAP +
          MEASURE_PAD_RIGHT +
          26
        : 110;
    const measureWidth = Math.max(minBeatWidth, minEventWidth, 130);
    const innerWidth = measureWidth - MEASURE_PAD_LEFT - MEASURE_PAD_RIGHT;

    // Position events proportionally by beat, then enforce minimum gap to avoid collisions
    const positions: number[] = [];
    let lastX = startX + MEASURE_PAD_LEFT - MIN_EVENT_GAP;

    for (const ev of events) {
      const ratio = Math.max(0, Math.min(0.95, ev.beat / Math.max(0.5, measureBeats)));
      const idealX = startX + MEASURE_PAD_LEFT + ratio * innerWidth;
      const x = Math.max(idealX, lastX + MIN_EVENT_GAP);
      positions.push(x);
      lastX = x;
    }

    const actualEndX = Math.max(
      startX + measureWidth,
      positions.length > 0 ? positions[positions.length - 1] + MEASURE_PAD_RIGHT + 14 : startX + measureWidth,
    );

    // Track accidentals active inside this measure
    const measureAlterState = new Map<string, -1 | 0 | 1>();

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const x = positions[i];

      if (ev.kind === 'note' && ev.note) {
        const note = ev.note;
        const staffOffset = noteToStaffOffset(note.step, note.octave, clef);
        const y = staffOffsetToY(staffOffset);
        const stemDirection: 'up' | 'down' = staffOffset >= 4 ? 'down' : 'up';
        const ledgerLinesY = computeLedgerLinesY(staffOffset);

        const stateKey = `${note.step}${note.octave}`;
        const prevAlter = measureAlterState.get(stateKey) ?? keyDefaults[note.step];
        let accidental: '♯' | '♭' | '♮' | null = null;
        if (note.alter !== prevAlter) {
          accidental =
            note.alter === 1 ? '♯' : note.alter === -1 ? '♭' : '♮';
          measureAlterState.set(stateKey, note.alter);
        }

        layoutNotes.push({
          note,
          x,
          y,
          staffOffset,
          stemDirection,
          ledgerLinesY,
          accidental,
        });
      } else if (ev.kind === 'rest' && ev.rest) {
        layoutRests.push({
          rest: ev.rest,
          x,
          y: STAFF_MIDDLE_Y,
        });
      }
    }

    measures.push({
      measureNumber: m,
      startX,
      endX: actualEndX,
      startBeat: (m - 1) * measureBeats,
      endBeat: m * measureBeats,
    });

    cursorX = actualEndX;
  }

  return {
    clef,
    headerWidth,
    clefX,
    keySigGlyphs,
    timeSigX,
    measures,
    notes: layoutNotes,
    rests: layoutRests,
    totalWidth: cursorX + 36,
    height: SHEET_HEIGHT,
  };
}

/**
 * Interpolates a continuous musical beat into an exact horizontal SVG X coordinate
 * for smooth playhead animation in Rhythm mode.
 */
export function beatToSheetX(layout: SheetLayout, beat: number): number {
  if (layout.measures.length === 0) return layout.headerWidth;
  if (beat <= 0) return layout.measures[0].startX + 18;

  for (const m of layout.measures) {
    if (beat >= m.startBeat && beat <= m.endBeat) {
      const span = Math.max(0.001, m.endBeat - m.startBeat);
      const frac = (beat - m.startBeat) / span;
      return m.startX + 20 + frac * Math.max(10, m.endX - m.startX - 36);
    }
  }

  const last = layout.measures[layout.measures.length - 1];
  return last.endX - 14;
}
