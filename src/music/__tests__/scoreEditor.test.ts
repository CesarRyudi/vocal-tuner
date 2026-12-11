import { describe, expect, it } from 'vitest';
import {
  deleteNote,
  durationTypeToBeats,
  insertNoteAfter,
  setNoteDuration,
  setNoteLyric,
  shiftNotePitch,
  updateSongMetadata,
} from '../scoreEditor';
import type { ScoreNote, Song } from '../types';

function makeNote(
  index: number,
  midi: number,
  startBeat: number,
  durationBeats = 1,
): ScoreNote {
  return {
    id: `n-${index}`,
    index,
    midi,
    step: 'C',
    alter: 0,
    octave: 4,
    startBeat,
    durationBeats,
    measure: Math.floor(startBeat / 4) + 1,
    beatInMeasure: startBeat % 4,
    durationType: 'quarter',
    dotted: false,
  };
}

function makeTestSong(keySignatureFifths = 0): Song {
  const notes = [
    makeNote(0, 60, 0, 1), // C4
    makeNote(1, 64, 1, 1), // E4
    makeNote(2, 67, 2, 1), // G4
    makeNote(3, 72, 3, 1), // C5
  ];
  return {
    id: 'test-song',
    title: 'Teste',
    sourceFormat: 'midi',
    bpm: 100,
    timeSignature: { beats: 4, beatType: 4 },
    keySignatureFifths,
    tracks: [
      {
        id: 't-1',
        name: 'Voz',
        clef: 'treble',
        notes,
        rests: [],
        minMidi: 60,
        maxMidi: 72,
      },
    ],
    activeTrackId: 't-1',
    totalMeasures: 1,
    createdAt: 0,
  };
}

describe('scoreEditor', () => {
  it('shifts note pitch by semitone/octave and spells accidentals using key signature', () => {
    const flatSong = makeTestSong(-2); // Bb Major (flat key)
    const down1 = shiftNotePitch(flatSong, 't-1', 0, -2); // C4 -> Bb3 (58)
    const note0 = down1.tracks[0].notes[0];
    expect(note0.midi).toBe(58);
    expect(note0.step).toBe('B');
    expect(note0.alter).toBe(-1);
    expect(note0.octave).toBe(3);
    expect(down1.tracks[0].minMidi).toBe(58);
    expect(down1.isEdited).toBe(true);

    const upOctave = shiftNotePitch(down1, 't-1', 0, 12); // Bb3 -> Bb4 (70)
    expect(upOctave.tracks[0].notes[0].midi).toBe(70);
    expect(upOctave.tracks[0].notes[0].octave).toBe(4);
  });

  it('changes note duration and ripples subsequent notes cleanly across measure boundaries', () => {
    const song = makeTestSong();
    expect(durationTypeToBeats('quarter', true)).toBe(1.5);
    expect(durationTypeToBeats('half', false)).toBe(2);

    // Lengthen note 1 from 1 beat (quarter) to 2 beats (half) -> shifts notes 2 & 3 by +1 beat
    const updated = setNoteDuration(song, 't-1', 1, 'half', false);
    const notes = updated.tracks[0].notes;
    expect(notes[1].durationBeats).toBe(2);
    expect(notes[1].durationType).toBe('half');
    expect(notes[2].startBeat).toBe(3);
    expect(notes[2].measure).toBe(1);
    expect(notes[3].startBeat).toBe(4);
    expect(notes[3].measure).toBe(2);
    expect(notes[3].beatInMeasure).toBe(0);
    expect(updated.totalMeasures).toBe(2);
  });

  it('inserts a duplicated note right after the selected note and shifts subsequent notes', () => {
    const song = makeTestSong();
    const { song: updated, insertedIndex } = insertNoteAfter(song, 't-1', 1);

    expect(insertedIndex).toBe(2);
    const notes = updated.tracks[0].notes;
    expect(notes).toHaveLength(5);
    expect(notes[2].midi).toBe(64); // Duplicated from note 1 (E4)
    expect(notes[2].startBeat).toBe(2);
    expect(notes[3].startBeat).toBe(3);
    expect(notes[4].startBeat).toBe(4);
    expect(notes[4].measure).toBe(2);
    expect(updated.totalMeasures).toBe(2);
  });

  it('deletes a note as a rest (preserving alignment) or with ripple (pulling melody closed)', () => {
    const song = makeTestSong();

    // Mode 'rest': removes note 1 without shifting notes 2 & 3, auto-generating a rest
    const asRest = deleteNote(song, 't-1', 1, 'rest');
    expect(asRest.nextSelectedIndex).toBe(1);
    expect(asRest.song.tracks[0].notes.map((n) => n.startBeat)).toEqual([0, 2, 3]);
    expect(asRest.song.tracks[0].rests).toHaveLength(1);
    expect(asRest.song.tracks[0].rests[0].startBeat).toBe(1);
    expect(asRest.song.tracks[0].rests[0].durationBeats).toBe(1);

    // Mode 'ripple': removes note 1 and pulls notes 2 & 3 earlier by 1 beat
    const rippled = deleteNote(song, 't-1', 1, 'ripple');
    expect(rippled.nextSelectedIndex).toBe(1);
    expect(rippled.song.tracks[0].notes.map((n) => n.startBeat)).toEqual([0, 1, 2]);
    expect(rippled.song.tracks[0].rests).toHaveLength(0);
  });

  it('updates note lyrics and song metadata (title & BPM)', () => {
    const song = makeTestSong();
    const withLyric = setNoteLyric(song, 't-1', 0, '  O  ');
    expect(withLyric.tracks[0].notes[0].lyric).toBe('O');

    const cleared = setNoteLyric(withLyric, 't-1', 0, '   ');
    expect(cleared.tracks[0].notes[0].lyric).toBeUndefined();

    const metaUpdated = updateSongMetadata(cleared, {
      title: '  Nova Melodia ',
      bpm: 118,
    });
    expect(metaUpdated.title).toBe('Nova Melodia');
    expect(metaUpdated.bpm).toBe(118);
    expect(metaUpdated.isEdited).toBe(true);
  });
});
