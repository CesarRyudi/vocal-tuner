/**
 * Lightweight RMS envelope onset detector.
 *
 * Distinguishes fresh note attacks / re-articulations (e.g. singing or plucking
 * the same pitch twice in a row: C4 -> C4) from a single continuous sustained tone.
 */
export class OnsetTracker {
  private prevRms = 0;
  private localTrough = 0;
  private localPeak = 0;
  private sawDip = false;
  private lastOnsetMs = -Infinity;
  private readonly minRms: number;
  private readonly cooldownMs: number;

  constructor(options?: { minRms?: number; cooldownMs?: number }) {
    this.minRms = options?.minRms ?? 0.008;
    this.cooldownMs = options?.cooldownMs ?? 110;
  }

  reset(): void {
    this.prevRms = 0;
    this.localTrough = 0;
    this.localPeak = 0;
    this.sawDip = false;
    this.lastOnsetMs = -Infinity;
  }

  /**
   * Feeds a frame's RMS amplitude and returns true if a fresh acoustic attack
   * (silence-to-sound or dip-then-rise transient) occurred on this frame.
   */
  update(rms: number, nowMs: number): boolean {
    const activeThreshold = this.minRms * 1.15;
    let onset = false;

    if (rms < activeThreshold) {
      // Quiet/breath gap primes the next sound entry as a fresh onset
      this.sawDip = true;
      this.localTrough = Math.min(this.localTrough || rms, rms);
      this.localPeak = rms;
    } else {
      if (this.prevRms < activeThreshold) {
        // Transition from silence into audible note
        onset = true;
      } else {
        // Track peak & dip inside continuous audio for tongued/plucked re-articulations
        if (rms > this.localPeak) {
          this.localPeak = rms;
        }
        if (this.localPeak > activeThreshold * 1.5 && rms < this.localPeak * 0.58) {
          this.sawDip = true;
          this.localTrough = rms;
        } else if (this.sawDip && rms < this.localTrough) {
          this.localTrough = rms;
        }

        if (
          this.sawDip &&
          rms > Math.max(activeThreshold * 1.3, this.localTrough * 1.45) &&
          rms > this.prevRms * 1.12
        ) {
          onset = true;
        }
      }
    }

    this.prevRms = rms;

    if (onset && nowMs - this.lastOnsetMs >= this.cooldownMs) {
      this.lastOnsetMs = nowMs;
      this.sawDip = false;
      this.localPeak = rms;
      this.localTrough = rms;
      return true;
    }

    return false;
  }
}
