import { marginPercentToCents } from './noteMath';
import type { PitchDetectionOptions } from './pitchDetector';
import type { SmoothingPreset } from './pitchSmoother';

export type InputProfile = 'voice' | 'instrument';

export interface InputProfileConfig {
  id: InputProfile;
  label: string;
  shortLabel: string;
  highPassHz: number;
  lowPassHz: number;
  detector: Required<PitchDetectionOptions>;
  defaultSmoothing: SmoothingPreset;
  /** Default error margin in % of half-semitone (15%..100%). */
  defaultMarginPercent: number;
  /** Default cents tolerance during musical practice. */
  defaultToleranceCents: number;
  /** Minimum sustained in-tune duration (ms) to validate a note in Note-by-Note / Section mode. */
  holdConfirmMs: number;
  /** Cooldown (ms) before a continuously sustained note begins confirming a repeated identical note. */
  repeatHoldCooldownMs: number;
  /** Grace window (ms) for initial pitch scoop/attack before counting a wrong note. */
  attackGraceMs: number;
  /** Brief tolerance (ms) for vibrato dips inside a hold window without resetting progress. */
  holdDropoutGraceMs: number;
}

export interface CalibratedPracticeParams {
  toleranceCents: number;
  holdConfirmMs: number;
  repeatHoldCooldownMs: number;
  attackGraceMs: number;
  holdDropoutGraceMs: number;
}

export const MIN_MARGIN_PERCENT = 15;
export const MAX_MARGIN_PERCENT = 100;

export const INPUT_PROFILES: Record<InputProfile, InputProfileConfig> = {
  voice: {
    id: 'voice',
    label: 'Voz',
    shortLabel: 'Voz',
    highPassHz: 65,
    lowPassHz: 1600,
    detector: {
      minFreq: 60,
      maxFreq: 1500,
      threshold: 0.18,
      minRms: 0.006,
    },
    defaultSmoothing: 'normal',
    defaultMarginPercent: 70,
    defaultToleranceCents: 35,
    holdConfirmMs: 295,
    repeatHoldCooldownMs: 320,
    attackGraceMs: 360,
    holdDropoutGraceMs: 95,
  },
  instrument: {
    id: 'instrument',
    label: 'Instrumento',
    shortLabel: 'Instr.',
    highPassHz: 40,
    lowPassHz: 3500,
    detector: {
      minFreq: 40,
      maxFreq: 3200,
      threshold: 0.15,
      minRms: 0.005,
    },
    defaultSmoothing: 'fast',
    defaultMarginPercent: 45,
    defaultToleranceCents: 23,
    holdConfirmMs: 260,
    repeatHoldCooldownMs: 260,
    attackGraceMs: 240,
    holdDropoutGraceMs: 60,
  },
};

/**
 * Dynamically scales pitch tolerance, hold confirmation speed, vibrato grace,
 * and attack grace from the user's chosen error margin (15%..100%).
 */
export function computeCalibratedPracticeParams(
  marginPercent: number,
  profile: InputProfile,
): CalibratedPracticeParams {
  const clamped = Math.max(
    MIN_MARGIN_PERCENT,
    Math.min(MAX_MARGIN_PERCENT, Math.round(marginPercent)),
  );
  // 0 = strictest (15%), 1 = most relaxed (100%)
  const ease = (clamped - MIN_MARGIN_PERCENT) / (MAX_MARGIN_PERCENT - MIN_MARGIN_PERCENT);
  const toleranceCents = marginPercentToCents(clamped);

  if (profile === 'instrument') {
    return {
      toleranceCents,
      holdConfirmMs: Math.round(300 - ease * 110), // 300ms strict .. 190ms relaxed
      repeatHoldCooldownMs: 260,
      attackGraceMs: Math.round(180 + ease * 180), // 180ms .. 360ms
      holdDropoutGraceMs: Math.round(40 + ease * 60), // 40ms .. 100ms
    };
  }

  return {
    toleranceCents,
    holdConfirmMs: Math.round(380 - ease * 130), // 380ms strict .. 250ms relaxed
    repeatHoldCooldownMs: 320,
    attackGraceMs: Math.round(240 + ease * 240), // 240ms .. 480ms
    holdDropoutGraceMs: Math.round(55 + ease * 95), // 55ms .. 150ms
  };
}
