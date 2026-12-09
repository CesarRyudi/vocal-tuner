import { describe, expect, it } from 'vitest';
import { VocalPitchSmoother } from '../pitchSmoother';

describe('VocalPitchSmoother', () => {
  it('filters out single-frame octave spikes without losing the sung note', () => {
    const smoother = new VocalPitchSmoother({ preset: 'normal' });
    smoother.update(440, 0);
    smoother.update(440, 25);
    smoother.update(440, 50);

    // Single-frame octave glitch (880 Hz)
    const afterGlitch = smoother.update(880, 75);
    expect(afterGlitch.state).toBe('active');
    expect(afterGlitch.midiFloat).toBeCloseTo(69, 1);
  });

  it('snaps quickly on a genuine note change (2+ frames)', () => {
    const smoother = new VocalPitchSmoother({ preset: 'normal' });
    smoother.update(440, 0); // A4 = 69
    smoother.update(440, 25);

    // Jump to C5 (523.25 Hz = MIDI 72)
    smoother.update(523.251, 50);
    const snapped = smoother.update(523.251, 75);
    expect(snapped.midiFloat).toBeCloseTo(72, 2);
  });

  it('dampens vocal vibrato (±30 cents at 5.5 Hz) in smooth preset', () => {
    const smoother = new VocalPitchSmoother({ preset: 'smooth' });
    const readings: number[] = [];

    for (let i = 0; i < 60; i++) {
      const tMs = i * 25;
      const vibratoCents = 30 * Math.sin(2 * Math.PI * 5.5 * (tMs / 1000));
      const freq = 440 * Math.pow(2, vibratoCents / 1200);
      const out = smoother.update(freq, tMs);
      if (i >= 15 && out.midiFloat !== null) {
        readings.push((out.midiFloat - 69) * 100);
      }
    }

    const maxDeviation = Math.max(...readings.map((c) => Math.abs(c)));
    // Raw vibrato peaks at 30 cents; smoothed output should be noticeably calmer
    expect(maxDeviation).toBeLessThan(18);
  });

  it('holds last note briefly during silence (breath pause) then returns to idle', () => {
    const smoother = new VocalPitchSmoother({ holdMs: 1500 });
    smoother.update(440, 1000);

    const holding = smoother.update(null, 2000);
    expect(holding.state).toBe('holding');
    expect(holding.midiFloat).toBeCloseTo(69, 3);

    const idle = smoother.update(null, 2600);
    expect(idle.state).toBe('idle');
    expect(idle.midiFloat).toBeNull();
  });
});
