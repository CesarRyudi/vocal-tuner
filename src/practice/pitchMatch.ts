import {
  centsToAccuracyPercent,
  centsToDeviationPercent,
  formatMidiNote,
  marginPercentToCents,
  type NotationMode,
  type TuningDirection,
} from '../audio/noteMath';

export interface PitchMatchOptions {
  toleranceCents: number;
  octaveShift: number;
  anyOctave: boolean;
}

export interface PitchMatchResult {
  effectiveTargetMidi: number;
  centsOff: number;
  /** Signed deviation as % of half-semitone (-100% .. +100% inside note zone). */
  deviationPercent: number;
  /** Pitch accuracy from 0% to 100% (100% = dead center). */
  accuracyPercent: number;
  semitonesOff: number;
  isMatch: boolean;
  isSameSemitone: boolean;
  direction: TuningDirection;
  detectedMidi: number;
}

export function resolveMarginToleranceCents(marginPercent: number): number {
  return marginPercentToCents(marginPercent);
}

export function describeMarginLevel(marginPercent: number): string {
  if (marginPercent <= 30) return 'Rigoroso';
  if (marginPercent <= 55) return 'Equilibrado';
  if (marginPercent <= 80) return 'Confortável';
  return 'Livre';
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
    deviationPercent: centsToDeviationPercent(centsOff),
    accuracyPercent: centsToAccuracyPercent(centsOff),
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
  if (match.isMatch) {
    return `✓ Afinado (${match.accuracyPercent}%) — mantenha`;
  }

  const absSemitones = Math.abs(match.semitonesOff);
  const roundedDev = Math.round(match.deviationPercent);
  const signedDev = `${roundedDev > 0 ? '+' : ''}${roundedDev}%`;

  if (absSemitones < 0.85) {
    return match.direction === 'flat'
      ? `↑ Suba um pouco (${signedDev})`
      : `↓ Desça um pouco (${signedDev})`;
  }

  const heard = formatMidiNote(match.detectedMidi, notation).full;
  return match.direction === 'flat'
    ? `↑ Muito grave — suba para ${targetLabel} (ouviu ${heard})`
    : `↓ Muito agudo — desça para ${targetLabel} (ouviu ${heard})`;
}
