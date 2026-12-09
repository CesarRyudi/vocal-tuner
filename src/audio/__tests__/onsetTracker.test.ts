import { describe, expect, it } from 'vitest';
import { OnsetTracker } from '../onsetTracker';

describe('OnsetTracker', () => {
  it('triggers onset on silence-to-sound transition', () => {
    const tracker = new OnsetTracker({ minRms: 0.01, cooldownMs: 100 });
    expect(tracker.update(0.002, 0)).toBe(false);
    expect(tracker.update(0.05, 50)).toBe(true);
    // Continuous sustain should not re-trigger
    expect(tracker.update(0.052, 75)).toBe(false);
    expect(tracker.update(0.049, 200)).toBe(false);
  });

  it('detects re-articulation when amplitude dips and rises again', () => {
    const tracker = new OnsetTracker({ minRms: 0.01, cooldownMs: 100 });
    expect(tracker.update(0.08, 0)).toBe(true);
    expect(tracker.update(0.08, 50)).toBe(false);
    // Breath or pluck decay dip below 58% of peak
    expect(tracker.update(0.03, 120)).toBe(false);
    // Re-attack rising sharply above trough
    expect(tracker.update(0.075, 160)).toBe(true);
  });

  it('respects cooldown window to avoid double triggers', () => {
    const tracker = new OnsetTracker({ minRms: 0.01, cooldownMs: 120 });
    expect(tracker.update(0.06, 0)).toBe(true);
    expect(tracker.update(0.002, 40)).toBe(false);
    expect(tracker.update(0.06, 80)).toBe(false);
    expect(tracker.update(0.002, 130)).toBe(false);
    expect(tracker.update(0.06, 150)).toBe(true);
  });
});
