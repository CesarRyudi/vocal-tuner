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
  /** Default cents tolerance during musical practice. */
  defaultToleranceCents: number;
  /** Minimum sustained in-tune duration (ms) to validate a note in Note-by-Note / Section mode. */
  holdConfirmMs: number;
  /** Grace window (ms) for initial pitch scoop/attack before counting a wrong note. */
  attackGraceMs: number;
  /** Brief tolerance (ms) for vibrato dips inside a hold window without resetting progress. */
  holdDropoutGraceMs: number;
}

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
      threshold: 0.16,
      minRms: 0.008,
    },
    defaultSmoothing: 'normal',
    defaultToleranceCents: 25,
    holdConfirmMs: 140,
    attackGraceMs: 320,
    holdDropoutGraceMs: 75,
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
      threshold: 0.14,
      minRms: 0.006,
    },
    defaultSmoothing: 'fast',
    defaultToleranceCents: 18,
    holdConfirmMs: 90,
    attackGraceMs: 200,
    holdDropoutGraceMs: 45,
  },
};
