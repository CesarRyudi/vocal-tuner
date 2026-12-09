import {
  formatMidiNote,
  type NotationMode,
  type TuningDirection,
} from '../audio/noteMath';
import { INPUT_PROFILES, type InputProfile } from '../audio/inputProfiles';

export type TolerancePreset = 'relaxed' | 'balanced' | 'strict';

export interface PitchMatchOptions {
  toleranceCents: number;
  octaveShift: number;
  anyOctave: boolean;
}

export interface PitchMatchResult {
  effectiveTargetMidi: number;
  centsOff: number;
  semitonesOff: number;
  isMatch: boolean;
  isSameSemitone: boolean;
  direction: TuningDirection;
  detectedMidi: number;
}

export function resolveToleranceCents(
  preset: TolerancePreset,
  profile: InputProfile,
): number {
  if (preset === 'relaxed') return 35;
  if (preset === 'strict') return 12;
  return INPUT_PROFILES[profile].defaultToleranceCents;
}

export function evaluatePitchAgainstTarget(
  detectedMidiFloat: number,
  targetMidi: number,
  options: PitchMatchOptions,
): PitchMatchResult {
  const effectiveTargetMidi = targetMidi + options.octaveShift * 12;
  let diffSemitones = detectedMidiFloat - effectiveTargetMidi;

  if (options.anyOctave) {
    // Wrap difference to [-6, +6) semitones so any octave is accepted
    diffSemitones = ((((diffSemitones + 6) % 12) + 12) % 12) - 6;
  }

  const centsOff = diffSemitones * 100;
  const absCents = Math.abs(centsOff);
  const isMatch = absCents <= options.toleranceCents;
  const direction: TuningDirection = isMatch
    ? 'in-tune'
    : centsOff < 0
      ? 'flat'
      : 'sharp';

  return {
    effectiveTargetMidi,
    centsOff,
    semitonesOff: diffSemitones,
    isMatch,
    isSameSemitone: absCents < 50,
    direction,
    detectedMidi: Math.round(detectedMidiFloat),
  };
}

export function formatPitchGuidance(
  match: PitchMatchResult,
  targetLabel: string,
  notation: NotationMode,
): string {
  const roundedCents = Math.round(match.centsOff);
  const signedCents = `${roundedCents > 0 ? '+' : ''}${roundedCents}¢`;

  if (match.isMatch) {
    return `✓ Afinado (${signedCents}) — mantenha`;
  }

  const absSemitones = Math.abs(match.semitonesOff);
  if (absSemitones < 0.85) {
    return match.direction === 'flat'
      ? `↑ Suba um pouco (${signedCents})`
      : `↓ Desça um pouco (${signedCents})`;
  }

  const heard = formatMidiNote(match.detectedMidi, notation).full;
  return match.direction === 'flat'
    ? `↑ Muito grave — suba para ${targetLabel} (ouviu ${heard})`
    : `↓ Muito agudo — desça para ${targetLabel} (ouviu ${heard})`;
}
