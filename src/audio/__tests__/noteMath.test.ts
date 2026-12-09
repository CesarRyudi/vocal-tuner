import { describe, expect, it } from 'vitest';
import {
  formatMidiNote,
  frequencyToMidiFloat,
  frequencyToPitchInfo,
  midiToFrequency,
} from '../noteMath';

describe('noteMath', () => {
  it('maps A4 (440 Hz) to MIDI 69 with 0 cents and in-tune zone', () => {
    const info = frequencyToPitchInfo(440);
    expect(info.midi).toBe(69);
    expect(info.octave).toBe(4);
    expect(info.cents).toBeCloseTo(0, 6);
    expect(info.targetFrequency).toBeCloseTo(440, 6);
    expect(info.zone).toBe('in-tune');
    expect(info.direction).toBe('in-tune');
  });

  it('formats notes in both letter (C D E) and solfege (Dó Ré Mi) notation', () => {
    expect(formatMidiNote(60, 'letter')).toMatchObject({
      base: 'C',
      accidental: '',
      octave: 4,
      full: 'C4',
    });
    expect(formatMidiNote(60, 'solfege')).toMatchObject({
      base: 'Dó',
      accidental: '',
      octave: 4,
      full: 'Dó4',
    });
    expect(formatMidiNote(70, 'letter').full).toBe('A#4');
    expect(formatMidiNote(70, 'solfege').full).toBe('Lá#4');
    expect(formatMidiNote(36, 'solfege').full).toBe('Dó2');
  });

  it('detects flat, close, and sharp zones accurately', () => {
    // -15 cents below A4
    const flatFreq = 440 * Math.pow(2, -15 / 1200);
    const flat = frequencyToPitchInfo(flatFreq);
    expect(flat.midi).toBe(69);
    expect(flat.cents).toBeCloseTo(-15, 3);
    expect(flat.direction).toBe('flat');
    expect(flat.zone).toBe('close');

    // +35 cents above A4
    const sharpFreq = 440 * Math.pow(2, 35 / 1200);
    const sharp = frequencyToPitchInfo(sharpFreq);
    expect(sharp.midi).toBe(69);
    expect(sharp.cents).toBeCloseTo(35, 3);
    expect(sharp.direction).toBe('sharp');
    expect(sharp.zone).toBe('far');
  });

  it('supports custom A4 reference calibration (e.g. 432 Hz)', () => {
    expect(frequencyToMidiFloat(432, 432)).toBeCloseTo(69, 6);
    expect(midiToFrequency(69, 432)).toBeCloseTo(432, 6);
    const info = frequencyToPitchInfo(432, 432);
    expect(info.midi).toBe(69);
    expect(info.cents).toBeCloseTo(0, 6);
  });
});
