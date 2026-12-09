export interface PitchDetectionOptions {
  /** Minimum fundamental frequency in Hz (default 60 Hz, covers down to B1/C2 bass). */
  minFreq?: number;
  /** Maximum fundamental frequency in Hz (default 1500 Hz, covers up to F#6 soprano). */
  maxFreq?: number;
  /** YIN CMNDF threshold (lower = stricter, default 0.16). */
  threshold?: number;
  /** Minimum RMS amplitude noise gate (default 0.008 ≈ -42 dBFS). */
  minRms?: number;
}

export interface PitchDetectionResult {
  frequency: number | null;
  clarity: number;
  rms: number;
}

const DEFAULT_OPTIONS: Required<PitchDetectionOptions> = {
  minFreq: 60,
  maxFreq: 1500,
  threshold: 0.16,
  minRms: 0.008,
};

/**
 * YIN fundamental frequency detector (de Cheveigné & Kawahara, 2002)
 * tuned for human singing voice.
 *
 * Uses DC-offset removal, Cumulative Mean Normalized Difference Function (CMNDF),
 * first-local-minimum thresholding (strong immunity to octave errors caused by
 * vocal formants), and parabolic interpolation for sub-cent precision.
 *
 * Pre-allocates internal scratch buffers so repeated calls inside an animation
 * loop produce zero heap allocations.
 */
export class YinPitchDetector {
  private opts: Required<PitchDetectionOptions>;
  private centered = new Float32Array(0);
  private cmndf = new Float32Array(0);

  constructor(options: PitchDetectionOptions = {}) {
    this.opts = { ...DEFAULT_OPTIONS, ...options };
  }

  setOptions(options: PitchDetectionOptions): void {
    this.opts = { ...this.opts, ...options };
  }

  detect(buffer: Float32Array, sampleRate: number): PitchDetectionResult {
    const n = buffer.length;
    if (n < 64 || sampleRate <= 0) {
      return { frequency: null, clarity: 0, rms: 0 };
    }

    // Remove DC offset and compute RMS in a single pass
    let mean = 0;
    for (let i = 0; i < n; i++) {
      mean += buffer[i];
    }
    mean /= n;

    if (this.centered.length < n) {
      this.centered = new Float32Array(n);
    }

    let sumSq = 0;
    for (let i = 0; i < n; i++) {
      const v = buffer[i] - mean;
      this.centered[i] = v;
      sumSq += v * v;
    }

    const rms = Math.sqrt(sumSq / n);
    if (rms < this.opts.minRms) {
      return { frequency: null, clarity: 0, rms };
    }

    const halfN = Math.floor(n / 2);
    const minLag = Math.max(2, Math.floor(sampleRate / this.opts.maxFreq));
    const maxLag = Math.min(
      halfN - 1,
      Math.ceil(sampleRate / this.opts.minFreq),
    );

    if (maxLag <= minLag + 1) {
      return { frequency: null, clarity: 0, rms };
    }

    // Integration window size: keep <= halfN so (windowSize + maxLag) <= n
    // Capped at 1536 samples (~32ms at 48kHz) for very fast mobile performance
    const windowSize = Math.min(halfN, 1536);

    if (this.cmndf.length <= maxLag + 1) {
      this.cmndf = new Float32Array(maxLag + 2);
    }

    const cmndf = this.cmndf;
    const x = this.centered;
    cmndf[0] = 1;

    let runningSum = 0;
    for (let tau = 1; tau <= maxLag; tau++) {
      let diff = 0;
      for (let j = 0; j < windowSize; j++) {
        const d = x[j] - x[j + tau];
        diff += d * d;
      }
      runningSum += diff;
      cmndf[tau] = runningSum > 0 ? (diff * tau) / runningSum : 1;
    }

    // Step 3: Find the first lag in [minLag, maxLag - 1] below threshold,
    // then follow the valley down to its local minimum.
    let bestTau = -1;
    const threshold = this.opts.threshold;

    for (let tau = minLag; tau < maxLag; tau++) {
      if (cmndf[tau] < threshold) {
        while (tau + 1 < maxLag && cmndf[tau + 1] < cmndf[tau]) {
          tau++;
        }
        bestTau = tau;
        break;
      }
    }

    if (bestTau === -1) {
      return { frequency: null, clarity: 0, rms };
    }

    const minVal = cmndf[bestTau];
    const clarity = Math.max(0, Math.min(1, 1 - minVal));

    // Step 4: Parabolic interpolation around bestTau for sub-sample precision
    let refinedTau = bestTau;
    if (bestTau > 1 && bestTau < maxLag) {
      const y0 = cmndf[bestTau - 1];
      const y1 = cmndf[bestTau];
      const y2 = cmndf[bestTau + 1];
      const denom = 2 * (y0 - 2 * y1 + y2);
      if (Math.abs(denom) > 1e-12) {
        const delta = (y0 - y2) / denom;
        if (Math.abs(delta) <= 1) {
          refinedTau = bestTau + delta;
        }
      }
    }

    const frequency = sampleRate / refinedTau;
    if (
      !Number.isFinite(frequency) ||
      frequency < this.opts.minFreq ||
      frequency > this.opts.maxFreq
    ) {
      return { frequency: null, clarity: 0, rms };
    }

    return { frequency, clarity, rms };
  }
}

/** Convenience one-shot helper for tests and simple callers. */
export function detectPitch(
  buffer: Float32Array,
  sampleRate: number,
  options?: PitchDetectionOptions,
): PitchDetectionResult {
  const detector = new YinPitchDetector(options);
  return detector.detect(buffer, sampleRate);
}
