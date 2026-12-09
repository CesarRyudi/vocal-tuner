import { describe, expect, it } from 'vitest';
import { importMusicBytes } from '../importSong';
import { parseMidi } from '../midiParser';

function writeVlq(value: number): number[] {
  const bytes: number[] = [value & 0x7f];
  let v = value >> 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

function uint32BE(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function uint16BE(n: number): number[] {
  return [(n >>> 8) & 0xff, n & 0xff];
}

function strBytes(s: string): number[] {
  return Array.from(new TextEncoder().encode(s));
}

function buildTrack(events: number[]): number[] {
  const full = [...events, 0x00, 0xff, 0x2f, 0x00];
  return [...strBytes('MTrk'), ...uint32BE(full.length), ...full];
}

function buildSampleMidi(): Uint8Array {
  const ppqn = 480;
  // Track 0: tempo 120 BPM (500000 us/beat), time sig 3/4, key sig F major (-1)
  const metaTrack = buildTrack([
    // Track Name "Minha Melodia"
    0x00, 0xff, 0x03, 13, ...strBytes('Minha Melodia'),
    // Tempo 120 BPM -> 500000 = 0x07A120
    0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20,
    // Time sig 3/4 (denom 2^2 = 4)
    0x00, 0xff, 0x58, 0x04, 0x03, 0x02, 24, 8,
    // Key sig -1 (F Major, 1 flat)
    0x00, 0xff, 0x59, 0x02, 0xff, 0x00,
  ]);

  // Track 1: Vocal melody with a chord on beat 1 (C4 + F4 -> should pick F4) and Bb4 on beat 2
  const vocalTrack = buildTrack([
    0x00, 0xff, 0x03, 5, ...strBytes('Vocal'),
    // Simultaneous C4 (60) + F4 (65) at tick 0 -> top melody note F4
    0x00, 0x90, 60, 90,
    0x00, 0x90, 65, 95,
    ...writeVlq(ppqn), 0x80, 60, 0,
    0x00, 0x80, 65, 0,
    // Bb4 (70) for 2 beats
    0x00, 0x90, 70, 90,
    ...writeVlq(ppqn * 2), 0x90, 70, 0, // Note On vel 0 = Note Off
    // A4 (69) at measure 2 beat 0 (tick 3*ppqn)
    0x00, 0x90, 69, 90,
    ...writeVlq(ppqn), 0x80, 69, 0,
  ]);

  // Track 2: Drums on channel 9 (should be filtered out when melodic track exists)
  const drumTrack = buildTrack([
    0x00, 0xff, 0x03, 5, ...strBytes('Drums'),
    0x00, 0x99, 36, 100,
    ...writeVlq(ppqn), 0x89, 36, 0,
  ]);

  const header = [
    ...strBytes('MThd'),
    ...uint32BE(6),
    ...uint16BE(1), // format 1
    ...uint16BE(3), // 3 tracks
    ...uint16BE(ppqn),
  ];

  return new Uint8Array([...header, ...metaTrack, ...vocalTrack, ...drumTrack]);
}

describe('parseMidi', () => {
  it('extracts tempo, time/key signatures, monophonic top melody, and flat spelling', () => {
    const song = parseMidi(buildSampleMidi(), 'teste.mid');

    expect(song.sourceFormat).toBe('midi');
    expect(song.title).toBe('Minha Melodia');
    expect(song.bpm).toBe(120);
    expect(song.timeSignature).toEqual({ beats: 3, beatType: 4 });
    expect(song.keySignatureFifths).toBe(-1);

    // Drum channel track ignored when melodic track exists
    expect(song.tracks).toHaveLength(1);
    const track = song.tracks[0];
    expect(track.name).toBe('Vocal');
    expect(track.notes).toHaveLength(3);

    // Beat 0: picked higher note F4 (65) over C4 (60)
    expect(track.notes[0]).toMatchObject({
      midi: 65,
      step: 'F',
      alter: 0,
      octave: 4,
      measure: 1,
      startBeat: 0,
      durationBeats: 1,
    });

    // Beat 1: Bb4 spelled with flat because keySignatureFifths = -1
    expect(track.notes[1]).toMatchObject({
      midi: 70,
      step: 'B',
      alter: -1,
      octave: 4,
      measure: 1,
      startBeat: 1,
      durationBeats: 2,
      durationType: 'half',
    });

    // Measure 2 beat 0: A4
    expect(track.notes[2]).toMatchObject({
      midi: 69,
      measure: 2,
      beatInMeasure: 0,
    });
  });

  it('auto-detects MIDI format via importMusicBytes', async () => {
    const song = await importMusicBytes(buildSampleMidi(), 'sample.midi');
    expect(song.sourceFormat).toBe('midi');
    expect(song.tracks[0].notes.length).toBe(3);
  });

  it('rejects invalid binary payloads with a clear error', () => {
    expect(() => parseMidi(new Uint8Array([1, 2, 3, 4]))).toThrow(/MIDI inválido/i);
  });
});
