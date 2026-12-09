import { frequencyToMidiFloat } from './noteMath';

export type SmoothingPreset = 'fast' | 'normal' | 'smooth';

export type SignalState = 'idle' | 'active' | 'holding';

export interface SmootherOutput {
  state: SignalState;
  midiFloat: number | null;
}

interface PresetParams {
  medianSize: number;
  alpha: number;
  jumpSemitones: number;
}

const PRESETS: Record<SmoothingPreset, PresetParams> = {
  fast: {
    medianSize: 2,
    alpha: 0.42,
    jumpSemitones: 0.65,
  },
  normal: {
    medianSize: 3,
    alpha: 0.3,
    jumpSemitones: 0.75,
  },
  smooth: {
    medianSize: 5,
    alpha: 0.13,
    jumpSemitones: 0.85,
  },
};

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

/**
 * Vocal pitch smoother operating in continuous MIDI (logarithmic) space.
 *
 * - Median window rejects single-frame octave/harmonic glitches.
 * - Adaptive EMA calms natural vocal vibrato (4–7 Hz) so the needle stays readable.
 * - Confirmed note jumps (> ~75-85 cents for 2 frames) snap immediately so
 *   vocal scales/melodies never feel sluggish.
 * - Breath hold keeps the last note softly displayed for ~1.5s on silence.
 */
export class VocalPitchSmoother {
  private preset: SmoothingPreset;
  private a4Hz: number;
  private readonly holdMs: number;

  private recentRaw: number[] = [];
  private smoothedMidi: number | null = null;
  private pendingJumpCount = 0;
  private lastValidTime = -Infinity;

  constructor(options?: {
    preset?: SmoothingPreset;
    a4Hz?: number;
    holdMs?: number;
  }) {
    this.preset = options?.preset ?? 'normal';
    this.a4Hz = options?.a4Hz ?? 440;
    this.holdMs = options?.holdMs ?? 1500;
  }

  setPreset(preset: SmoothingPreset): void {
    if (this.preset !== preset) {
      this.preset = preset;
      const maxLen = PRESETS[preset].medianSize;
      if (this.recentRaw.length > maxLen) {
        this.recentRaw = this.recentRaw.slice(-maxLen);
      }
    }
  }

  setA4Hz(a4Hz: number): void {
    if (this.a4Hz !== a4Hz && this.smoothedMidi !== null) {
      // Preserve physical pitch when changing A4 reference
      const shift = 12 * Math.log2(this.a4Hz / a4Hz);
      this.smoothedMidi += shift;
      this.recentRaw = this.recentRaw.map((m) => m + shift);
    }
    this.a4Hz = a4Hz;
  }

  reset(): void {
    this.recentRaw = [];
    this.smoothedMidi = null;
    this.pendingJumpCount = 0;
    this.lastValidTime = -Infinity;
  }

  update(frequency: number | null, nowMs: number): SmootherOutput {
    if (frequency === null || !Number.isFinite(frequency) || frequency <= 0) {
      this.pendingJumpCount = 0;
      this.recentRaw = [];

      if (
        this.smoothedMidi !== null &&
        nowMs - this.lastValidTime <= this.holdMs
      ) {
        return { state: 'holding', midiFloat: this.smoothedMidi };
      }

      this.smoothedMidi = null;
      return { state: 'idle', midiFloat: null };
    }

    const params = PRESETS[this.preset];
    const midiRaw = frequencyToMidiFloat(frequency, this.a4Hz);

    this.recentRaw.push(midiRaw);
    if (this.recentRaw.length > params.medianSize) {
      this.recentRaw.shift();
    }

    const medMidi = median(this.recentRaw);
    this.lastValidTime = nowMs;

    if (this.smoothedMidi === null) {
      this.smoothedMidi = medMidi;
      this.pendingJumpCount = 0;
      return { state: 'active', midiFloat: this.smoothedMidi };
    }

    const deltaFromSmoothed = Math.abs(midiRaw - this.smoothedMidi);
    if (deltaFromSmoothed >= params.jumpSemitones) {
      this.pendingJumpCount++;
      if (this.pendingJumpCount >= 2) {
        // Confirmed note change: snap immediately and reset median history
        this.smoothedMidi = midiRaw;
        this.recentRaw = [midiRaw];
        this.pendingJumpCount = 0;
      }
      return { state: 'active', midiFloat: this.smoothedMidi };
    }

    this.pendingJumpCount = 0;
    this.smoothedMidi =
      this.smoothedMidi + params.alpha * (medMidi - this.smoothedMidi);

    return { state: 'active', midiFloat: this.smoothedMidi };
  }
}
