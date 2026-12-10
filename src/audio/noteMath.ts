export type NotationMode = 'letter' | 'solfege';

export type TuningZone = 'in-tune' | 'close' | 'far';

export type TuningDirection = 'flat' | 'in-tune' | 'sharp';

export interface NoteNameParts {
  base: string;
  accidental: string;
  octave: number;
  compact: string;
  full: string;
}

export interface PitchInfo {
  frequency: number;
  midiFloat: number;
  midi: number;
  noteIndex: number;
  octave: number;
  cents: number;
  /** Signed deviation as percentage of half-semitone boundary (-100% .. +100%). */
  deviationPercent: number;
  /** Tuning precision score from 0% (halfway to neighbor note) to 100% (exact pitch). */
  accuracyPercent: number;
  targetFrequency: number;
  zone: TuningZone;
  direction: TuningDirection;
}

export const IN_TUNE_THRESHOLD_CENTS = 8;
export const CLOSE_THRESHOLD_CENTS = 25;

export function centsToDeviationPercent(cents: number): number {
  return (cents / 50) * 100;
}

export function centsToAccuracyPercent(cents: number): number {
  return Math.max(0, Math.min(100, Math.round(100 - Math.abs(cents) * 2)));
}

export function marginPercentToCents(marginPercent: number): number {
  const clamped = Math.max(10, Math.min(100, marginPercent));
  return Math.round((clamped / 100) * 50);
}

const LETTER_NOTES: ReadonlyArray<{ base: string; accidental: string }> = [
  { base: 'C', accidental: '' },
  { base: 'C', accidental: '#' },
  { base: 'D', accidental: '' },
  { base: 'D', accidental: '#' },
  { base: 'E', accidental: '' },
  { base: 'F', accidental: '' },
  { base: 'F', accidental: '#' },
  { base: 'G', accidental: '' },
  { base: 'G', accidental: '#' },
  { base: 'A', accidental: '' },
  { base: 'A', accidental: '#' },
  { base: 'B', accidental: '' },
];

const SOLFEGE_NOTES: ReadonlyArray<{ base: string; accidental: string }> = [
  { base: 'Dó', accidental: '' },
  { base: 'Dó', accidental: '#' },
  { base: 'Ré', accidental: '' },
  { base: 'Ré', accidental: '#' },
  { base: 'Mi', accidental: '' },
  { base: 'Fá', accidental: '' },
  { base: 'Fá', accidental: '#' },
  { base: 'Sol', accidental: '' },
  { base: 'Sol', accidental: '#' },
  { base: 'Lá', accidental: '' },
  { base: 'Lá', accidental: '#' },
  { base: 'Si', accidental: '' },
];

export function frequencyToMidiFloat(frequency: number, a4Hz = 440): number {
  return 69 + 12 * Math.log2(frequency / a4Hz);
}

export function midiToFrequency(midi: number, a4Hz = 440): number {
  return a4Hz * Math.pow(2, (midi - 69) / 12);
}

export function formatMidiNote(
  midi: number,
  notation: NotationMode = 'letter',
): NoteNameParts {
  const noteIndex = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const table = notation === 'solfege' ? SOLFEGE_NOTES : LETTER_NOTES;
  const entry = table[noteIndex];
  const compact = `${entry.base}${entry.accidental}`;
  return {
    base: entry.base,
    accidental: entry.accidental,
    octave,
    compact,
    full: `${compact}${octave}`,
  };
}

export function frequencyToPitchInfo(
  frequency: number,
  a4Hz = 440,
): PitchInfo {
  const midiFloat = frequencyToMidiFloat(frequency, a4Hz);
  const midi = Math.round(midiFloat);
  const noteIndex = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const cents = (midiFloat - midi) * 100;
  const targetFrequency = midiToFrequency(midi, a4Hz);

  const absCents = Math.abs(cents);
  let zone: TuningZone;
  let direction: TuningDirection;

  if (absCents <= IN_TUNE_THRESHOLD_CENTS) {
    zone = 'in-tune';
    direction = 'in-tune';
  } else {
    zone = absCents <= CLOSE_THRESHOLD_CENTS ? 'close' : 'far';
    direction = cents < 0 ? 'flat' : 'sharp';
  }

  return {
    frequency,
    midiFloat,
    midi,
    noteIndex,
    octave,
    cents,
    deviationPercent: centsToDeviationPercent(cents),
    accuracyPercent: centsToAccuracyPercent(cents),
    targetFrequency,
    zone,
    direction,
  };
}

export function midiFloatToPitchInfo(
  midiFloat: number,
  a4Hz = 440,
): PitchInfo {
  const frequency = midiToFrequency(midiFloat, a4Hz);
  return frequencyToPitchInfo(frequency, a4Hz);
}
