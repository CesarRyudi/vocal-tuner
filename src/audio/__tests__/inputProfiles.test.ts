import { describe, expect, it } from 'vitest';
import {
  computeCalibratedPracticeParams,
  INPUT_PROFILES,
} from '../inputProfiles';
import { YinPitchDetector } from '../pitchDetector';
import { VocalPitchSmoother } from '../pitchSmoother';

function generateSine(
  freq: number,
  sampleRate = 48000,
  length = 4096,
  amplitude = 0.4,
): Float32Array {
  const buf = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    buf[i] = amplitude * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  }
  return buf;
}

describe('Input profiles (voice vs instrument)', () => {
  it('detects low bass E1 (41.2 Hz) and high flute C7 (2093 Hz) under instrument profile', () => {
    const detector = new YinPitchDetector(INPUT_PROFILES.instrument.detector);

    const bassE1 = detector.detect(generateSine(41.2, 48000, 4096), 48000);
    expect(bassE1.frequency).not.toBeNull();
    expect(Math.abs(bassE1.frequency! - 41.2)).toBeLessThan(0.5);

    const highC7 = detector.detect(generateSine(2093.0, 48000, 4096), 48000);
    expect(highC7.frequency).not.toBeNull();
    expect(Math.abs(highC7.frequency! - 2093.0)).toBeLessThan(2.0);
  });

  it('switches detector options dynamically without re-instantiating', () => {
    const detector = new YinPitchDetector(INPUT_PROFILES.voice.detector);
    // 41.2 Hz (bass E1) is below voice minFreq (60 Hz) so voice profile rejects it
    expect(detector.detect(generateSine(41.2), 48000).frequency).toBeNull();

    detector.setOptions(INPUT_PROFILES.instrument.detector);
    const detectedLow = detector.detect(generateSine(41.2), 48000);
    expect(detectedLow.frequency).not.toBeNull();
    expect(Math.abs(detectedLow.frequency! - 41.2)).toBeLessThan(0.5);

    const detectedHigh = detector.detect(generateSine(2093.0), 48000);
    expect(detectedHigh.frequency).not.toBeNull();
    expect(Math.abs(detectedHigh.frequency! - 2093.0)).toBeLessThan(2.0);
  });

  it('supports fast smoothing preset for snappy instrument tracking', () => {
    const smoother = new VocalPitchSmoother({ preset: 'fast' });
    const f1 = smoother.update(440, 0);
    expect(f1.midiFloat).toBeCloseTo(69, 3);
    // Jump by 1 semitone (A4 -> A#4 = 466.16 Hz)
    smoother.update(466.16, 25);
    const f3 = smoother.update(466.16, 50);
    expect(f3.midiFloat).toBeCloseTo(70, 1);
  });

  it('scales tolerance, hold speed, and vibrato grace dynamically from error margin %', () => {
    const strict = computeCalibratedPracticeParams(20, 'voice');
    const comfortable = computeCalibratedPracticeParams(70, 'voice');
    const relaxed = computeCalibratedPracticeParams(95, 'voice');

    expect(strict.toleranceCents).toBeLessThan(comfortable.toleranceCents);
    expect(comfortable.toleranceCents).toBeLessThan(relaxed.toleranceCents);
    // More relaxed margin also confirms faster and tolerates more vibrato/attack,
    // while still requiring a deliberate sustained hold to avoid accidental triggers
    expect(relaxed.holdConfirmMs).toBeLessThan(comfortable.holdConfirmMs);
    expect(comfortable.holdConfirmMs).toBeLessThan(strict.holdConfirmMs);
    expect(comfortable.holdConfirmMs).toBeGreaterThanOrEqual(180);
    expect(relaxed.holdDropoutGraceMs).toBeGreaterThan(strict.holdDropoutGraceMs);
    expect(relaxed.attackGraceMs).toBeGreaterThan(strict.attackGraceMs);
  });
});
