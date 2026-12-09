import { midiToSpelling } from './musicTheory';
import type { Song, SongTrack, SongTransposition } from './types';

export const MIN_OCTAVE_SHIFT = -2;
export const MAX_OCTAVE_SHIFT = 2;

export const DEFAULT_TRANSPOSITION: SongTransposition = {
  octaveShift: 0,
  semitoneShift: 0,
};

/**
 * Normalizes an arbitrary octave + semitone adjustment so semitoneShift stays
 * inside [-11, +11] (carrying full octaves into octaveShift within [-2, +2]).
 */
export function normalizeTransposition(
  octaveShift: number,
  semitoneShift: number,
): SongTransposition {
  let oct = Math.trunc(octaveShift);
  let semi = Math.trunc(semitoneShift);

  while (semi >= 12 && oct < MAX_OCTAVE_SHIFT) {
    semi -= 12;
    oct += 1;
  }
  while (semi <= -12 && oct > MIN_OCTAVE_SHIFT) {
    semi += 12;
    oct -= 1;
  }

  oct = Math.max(MIN_OCTAVE_SHIFT, Math.min(MAX_OCTAVE_SHIFT, oct));
  semi = Math.max(-11, Math.min(11, semi));

  return { octaveShift: oct, semitoneShift: semi };
}

export function totalTranspositionSemitones(t: SongTransposition): number {
  return t.octaveShift * 12 + t.semitoneShift;
}

/**
 * Transposes a Circle-of-Fifths key signature by a semitone delta, always
 * selecting the cleanest standard enharmonic spelling in [-5, +6] (≤ 6 accidentals).
 */
export function transposeKeyFifths(fifths: number, semitones: number): number {
  const deltaSemis = ((semitones % 12) + 12) % 12;
  if (deltaSemis === 0) {
    return Math.max(-7, Math.min(7, Math.round(fifths)));
  }
  // +1 semitone = +7 fifths mod 12
  const raw = Math.round(fifths) + deltaSemis * 7;
  // Map into [-5, +6]: Db(-5), Ab(-4), Eb(-3), Bb(-2), F(-1), C(0), G(+1), D(+2), A(+3), E(+4), B(+5), F#(+6)
  return ((((raw + 5) % 12) + 12) % 12) - 5;
}

/**
 * Applies fine key transposition (semitoneShift) to a Song + Track for sheet
 * engraving, pitch spelling, key signature, and target MIDI generation.
 * Octave shifts are handled separately (8va/8vb staff readability + target shift).
 */
export function transposeSongKey(
  song: Song,
  track: SongTrack,
  semitoneShift: number,
): { song: Song; track: SongTrack } {
  const safeShift = Math.max(-11, Math.min(11, Math.trunc(semitoneShift)));
  if (safeShift === 0) {
    return { song, track };
  }

  const nextFifths = transposeKeyFifths(song.keySignatureFifths, safeShift);
  const nextNotes = track.notes.map((note) => {
    const nextMidi = Math.max(21, Math.min(108, note.midi + safeShift));
    const { step, alter, octave } = midiToSpelling(nextMidi, nextFifths);
    return {
      ...note,
      midi: nextMidi,
      step,
      alter,
      octave,
    };
  });

  const midis = nextNotes.map((n) => n.midi);
  const nextTrack: SongTrack = {
    ...track,
    notes: nextNotes,
    minMidi: midis.length > 0 ? Math.min(...midis) : track.minMidi,
    maxMidi: midis.length > 0 ? Math.max(...midis) : track.maxMidi,
  };

  const nextSong: Song = {
    ...song,
    keySignatureFifths: nextFifths,
  };

  return { song: nextSong, track: nextTrack };
}

/**
 * Formats a semitone shift in musician-friendly Portuguese (tons + semitons).
 * Examples: -4 -> "−2 tons (−4 st)", -1 -> "−½ tom (−1 st)", +3 -> "+1½ tom (+3 st)".
 */
export function formatSemitoneShift(semitones: number): string {
  const s = Math.trunc(semitones);
  if (s === 0) return 'Tom original';

  const sign = s > 0 ? '+' : '−';
  const abs = Math.abs(s);
  const wholeTons = Math.floor(abs / 2);
  const hasHalf = abs % 2 === 1;

  let tonePart: string;
  if (wholeTons === 0) {
    tonePart = '½ tom';
  } else if (hasHalf) {
    tonePart = `${wholeTons}½ ${wholeTons === 1 ? 'tom' : 'tons'}`;
  } else {
    tonePart = `${wholeTons} ${wholeTons === 1 ? 'tom' : 'tons'}`;
  }

  return `${sign}${tonePart} (${sign}${abs} st)`;
}

export function formatOctaveShift(octaveShift: number): string {
  const o = Math.trunc(octaveShift);
  if (o === 0) return 'Oitava original';
  const abs = Math.abs(o);
  const sign = o > 0 ? '+' : '−';
  return `${sign}${abs} ${abs === 1 ? 'oitava' : 'oitavas'}`;
}

export function formatTranspositionBadge(t?: SongTransposition): string | null {
  if (!t || (t.octaveShift === 0 && t.semitoneShift === 0)) return null;
  const parts: string[] = [];
  if (t.octaveShift !== 0) {
    parts.push(`${t.octaveShift > 0 ? '+' : '−'}${Math.abs(t.octaveShift)} 8ª`);
  }
  if (t.semitoneShift !== 0) {
    const abs = Math.abs(t.semitoneShift);
    const sign = t.semitoneShift > 0 ? '+' : '−';
    const whole = Math.floor(abs / 2);
    const half = abs % 2 === 1;
    const label =
      whole === 0
        ? '½ tom'
        : half
          ? `${whole}½t`
          : `${whole} ${whole === 1 ? 'tom' : 'tons'}`;
    parts.push(`${sign}${label}`);
  }
  return parts.join(' · ');
}
