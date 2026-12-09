import { describe, expect, it } from 'vitest';
import { BUILTIN_SONGS } from '../builtinSongs';
import { getActiveTrack } from '../musicTheory';
import {
  beatToSheetX,
  buildSheetLayout,
  computeLedgerLinesY,
  midiFloatToStaffY,
  noteToStaffOffset,
  STAFF_BOTTOM_Y,
  STAFF_LINE_SPACING,
  STAFF_MIDDLE_Y,
  STAFF_TOP_Y,
  staffOffsetToY,
} from '../sheetLayout';

describe('sheetLayout music engraving geometry', () => {
  it('places treble and bass clef reference notes accurately on staff lines', () => {
    // Treble: E4 = bottom line (0), B4 = middle line (4), F5 = top line (8)
    expect(noteToStaffOffset('E', 4, 'treble')).toBe(0);
    expect(staffOffsetToY(0)).toBe(STAFF_BOTTOM_Y);

    expect(noteToStaffOffset('B', 4, 'treble')).toBe(4);
    expect(staffOffsetToY(4)).toBe(STAFF_MIDDLE_Y);

    expect(noteToStaffOffset('F', 5, 'treble')).toBe(8);
    expect(staffOffsetToY(8)).toBe(STAFF_TOP_Y);

    // Bass: G2 = bottom line (0), D3 = middle line (4), A3 = top line (8)
    expect(noteToStaffOffset('G', 2, 'bass')).toBe(0);
    expect(noteToStaffOffset('D', 3, 'bass')).toBe(4);
    expect(noteToStaffOffset('A', 3, 'bass')).toBe(8);
  });

  it('computes accurate ledger lines for middle C (treble) and high A5', () => {
    // C4 on treble clef sits at offset -2 -> 1 ledger line below bottom line
    const c4Offset = noteToStaffOffset('C', 4, 'treble');
    expect(c4Offset).toBe(-2);
    expect(computeLedgerLinesY(c4Offset)).toEqual([
      STAFF_BOTTOM_Y + STAFF_LINE_SPACING,
    ]);

    // A5 on treble clef sits at offset 10 -> 1 ledger line above top line
    const a5Offset = noteToStaffOffset('A', 5, 'treble');
    expect(a5Offset).toBe(10);
    expect(computeLedgerLinesY(a5Offset)).toEqual([
      STAFF_TOP_Y - STAFF_LINE_SPACING,
    ]);

    // Notes inside the 5-line staff require zero ledger lines
    expect(computeLedgerLinesY(4)).toEqual([]);
  });

  it('builds complete layout with key signature flats and non-overlapping note X positions', () => {
    // Parabéns pra Você is in F Major (-1 flat: Bb4 in key signature)
    const happyBirthday = BUILTIN_SONGS.find(
      (s) => s.id === 'builtin-happy-birthday',
    )!;
    const track = getActiveTrack(happyBirthday);
    const layout = buildSheetLayout(happyBirthday, track);

    expect(layout.keySigGlyphs).toHaveLength(1);
    expect(layout.keySigGlyphs[0].symbol).toBe('♭');
    expect(layout.notes).toHaveLength(track.notes.length);

    // Every consecutive note strictly increases in X with safe spacing
    for (let i = 1; i < layout.notes.length; i++) {
      expect(layout.notes[i].x - layout.notes[i - 1].x).toBeGreaterThanOrEqual(40);
    }

    // Bb4 belongs to F Major key signature -> no redundant accidental drawn
    const bbNote = layout.notes.find(
      (n) => n.note.step === 'B' && n.note.alter === -1,
    );
    expect(bbNote).toBeDefined();
    expect(bbNote!.accidental).toBeNull();
  });

  it('projects live MIDI pitch smoothly onto vertical staff coordinates', () => {
    const e4Y = midiFloatToStaffY(64, 'treble'); // E4 = MIDI 64
    const f5Y = midiFloatToStaffY(77, 'treble'); // F5 = MIDI 77
    expect(e4Y).toBeCloseTo(STAFF_BOTTOM_Y, 1);
    expect(f5Y).toBeCloseTo(STAFF_TOP_Y, 1);
    expect(midiFloatToStaffY(69, 'treble')).toBeLessThan(e4Y);
  });

  it('maps beat progress monotonically to X for playhead tracking', () => {
    const ode = BUILTIN_SONGS.find((s) => s.id === 'builtin-ode-to-joy')!;
    const layout = buildSheetLayout(ode, getActiveTrack(ode));
    const x0 = beatToSheetX(layout, 0);
    const x4 = beatToSheetX(layout, 4);
    const x8 = beatToSheetX(layout, 8);
    expect(x4).toBeGreaterThan(x0);
    expect(x8).toBeGreaterThan(x4);
  });
});
