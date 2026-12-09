import { describe, expect, it } from 'vitest';
import { frequencyToPitchInfo } from '../noteMath';
import { detectPitch, YinPitchDetector } from '../pitchDetector';

const SAMPLE_RATE = 48000;
const BUFFER_SIZE = 4096;

function makeSine(freq: number, amplitude = 0.4, dcOffset = 0): Float32Array {
  const buf = new Float32Array(BUFFER_SIZE);
  for (let i = 0; i < BUFFER_SIZE; i++) {
    buf[i] =
      dcOffset + amplitude * Math.sin((2 * Math.PI * freq * i) / SAMPLE_RATE);
  }
  return buf;
}

/**
 * Simulates a singing voice where vocal formants boost the 2nd and 3rd
 * harmonics ABOVE the fundamental F0 (the #1 cause of octave errors in naive tuners).
 */
function makeVocalHarmonicWave(f0: number): Float32Array {
  const buf = new Float32Array(BUFFER_SIZE);
  for (let i = 0; i < BUFFER_SIZE; i++) {
    const t = i / SAMPLE_RATE;
    buf[i] =
      0.22 * Math.sin(2 * Math.PI * f0 * t) + // fundamental (weaker!)
      0.42 * Math.sin(2 * Math.PI * f0 * 2 * t + 0.4) + // strong 2nd harmonic
      0.34 * Math.sin(2 * Math.PI * f0 * 3 * t + 1.1) + // strong 3rd harmonic
      0.15 * Math.sin(2 * Math.PI * f0 * 4 * t + 0.2);
  }
  return buf;
}

describe('YinPitchDetector', () => {
  it('detects pure tones across full singing range (C2 to F6) within 1 cent', () => {
    const testNotes = [
      { name: 'C2 (bass)', freq: 65.406 },
      { name: 'E2 (baritone)', freq: 82.407 },
      { name: 'C3 (tenor)', freq: 130.813 },
      { name: 'A3', freq: 220.0 },
      { name: 'C4 (middle C)', freq: 261.626 },
      { name: 'A4 (concert A)', freq: 440.0 },
      { name: 'C5 (soprano)', freq: 523.251 },
      { name: 'C6 (high C)', freq: 1046.502 },
      { name: 'F6 (high soprano)', freq: 1396.913 },
    ];

    const detector = new YinPitchDetector();

    for (const note of testNotes) {
      const res = detector.detect(makeSine(note.freq), SAMPLE_RATE);
      expect(res.frequency, `${note.name} should be detected`).not.toBeNull();
      const centsError = Math.abs(
        1200 * Math.log2(res.frequency! / note.freq),
      );
      expect(centsError, `${note.name} error`).toBeLessThan(1.0);
      expect(res.clarity).toBeGreaterThan(0.95);
    }
  });

  it('avoids octave errors when vocal 2nd/3rd harmonics are louder than F0', () => {
    const vocalPitches = [110.0, 196.0, 261.626, 329.628, 440.0, 587.33];
    const detector = new YinPitchDetector();

    for (const f0 of vocalPitches) {
      const res = detector.detect(makeVocalHarmonicWave(f0), SAMPLE_RATE);
      expect(res.frequency).not.toBeNull();
      const centsError = Math.abs(1200 * Math.log2(res.frequency! / f0));
      expect(centsError).toBeLessThan(2.0);
      expect(frequencyToPitchInfo(res.frequency!).targetFrequency).toBeCloseTo(
        f0,
        0,
      );
    }
  });

  it('handles microphone DC offset gracefully', () => {
    const buf = makeSine(440, 0.25, 0.35);
    const res = detectPitch(buf, SAMPLE_RATE);
    expect(res.frequency).not.toBeNull();
    expect(Math.abs(res.frequency! - 440)).toBeLessThan(0.3);
  });

  it('rejects silence and unvoiced white noise (breath / consonants)', () => {
    const silence = new Float32Array(BUFFER_SIZE);
    expect(detectPitch(silence, SAMPLE_RATE).frequency).toBeNull();

    // Deterministic pseudo-random white noise simulating sibilant/breath
    const noise = new Float32Array(BUFFER_SIZE);
    let seed = 1234567;
    for (let i = 0; i < BUFFER_SIZE; i++) {
      seed = (seed * 16807) % 2147483647;
      noise[i] = ((seed / 2147483647) * 2 - 1) * 0.2;
    }
    expect(detectPitch(noise, SAMPLE_RATE).frequency).toBeNull();
  });
});
