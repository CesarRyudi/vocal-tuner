import { describe, expect, it } from 'vitest';
import { BUILTIN_SONGS } from '../builtinSongs';
import { getActiveTrack } from '../musicTheory';
import {
  formatSemitoneShift,
  formatTranspositionBadge,
  normalizeTransposition,
  transposeKeyFifths,
  transposeSongKey,
} from '../transpose';

describe('transpose (octave & key/tone transposition)', () => {
  it('computes clean Circle-of-Fifths key signatures when shifting by tones/semitones', () => {
    // C Major (0) down 2 whole tones (-4 st) -> Ab Major (-4 flats)
    expect(transposeKeyFifths(0, -4)).toBe(-4);
    // C Major (0) up 1 whole tone (+2 st) -> D Major (+2 sharps)
    expect(transposeKeyFifths(0, 2)).toBe(2);
    // F Major (-1) down 1 whole tone (-2 st) -> Eb Major (-3 flats)
    expect(transposeKeyFifths(-1, -2)).toBe(-3);
    // C Major (0) down 1 semitone (-1 st) -> B Major (+5 sharps, cleaner than 7 flats)
    expect(transposeKeyFifths(0, -1)).toBe(5);
  });

  it('transposes song notes, MIDI targets, and enharmonic spelling down 2 whole tones', () => {
    const scale = BUILTIN_SONGS.find((s) => s.id === 'builtin-c-major-scale')!;
    const track = getActiveTrack(scale);

    // Down 2 whole tones = -4 semitones (C4 -> Ab3 = MIDI 56)
    const { song: shiftedSong, track: shiftedTrack } = transposeSongKey(
      scale,
      track,
      -4,
    );

    expect(shiftedSong.keySignatureFifths).toBe(-4); // Ab Major
    expect(shiftedTrack.notes[0]).toMatchObject({
      midi: 56,
      step: 'A',
      alter: -1,
      octave: 3,
    });
    expect(shiftedTrack.notes[1]).toMatchObject({
      midi: 58,
      step: 'B',
      alter: -1,
      octave: 3,
    });
    expect(shiftedTrack.notes[2]).toMatchObject({
      midi: 60,
      step: 'C',
      alter: 0,
      octave: 4,
    });
    expect(shiftedTrack.minMidi).toBe(56);
    expect(shiftedTrack.maxMidi).toBe(68);
  });

  it('normalizes semitone overflow cleanly into octave shifts within [-2, +2]', () => {
    expect(normalizeTransposition(0, -12)).toEqual({
      octaveShift: -1,
      semitoneShift: 0,
    });
    expect(normalizeTransposition(0, -14)).toEqual({
      octaveShift: -1,
      semitoneShift: -2,
    });
    expect(normalizeTransposition(1, 13)).toEqual({
      octaveShift: 2,
      semitoneShift: 1,
    });
    // Clamps at max bounds
    expect(normalizeTransposition(-2, -14)).toEqual({
      octaveShift: -2,
      semitoneShift: -11,
    });
  });

  it('formats tones and semitones clearly in Portuguese', () => {
    expect(formatSemitoneShift(0)).toBe('Tom original');
    expect(formatSemitoneShift(-4)).toBe('−2 tons (−4 st)');
    expect(formatSemitoneShift(-2)).toBe('−1 tom (−2 st)');
    expect(formatSemitoneShift(-1)).toBe('−½ tom (−1 st)');
    expect(formatSemitoneShift(3)).toBe('+1½ tom (+3 st)');
    expect(
      formatTranspositionBadge({ octaveShift: -1, semitoneShift: -4 }),
    ).toBe('−1 8ª · −2 tons');
  });
});
