import {
  beatsPerMeasure,
  computeRestsFromNotes,
  midiToSpelling,
} from './musicTheory';
import type {
  NoteDurationType,
  ScoreNote,
  Song,
  SongTrack,
} from './types';

export const MIN_EDIT_MIDI = 24; // C1
export const MAX_EDIT_MIDI = 108; // C8
export const MIN_EDIT_BPM = 30;
export const MAX_EDIT_BPM = 260;

const BASE_BEATS: Record<NoteDurationType, number> = {
  whole: 4,
  half: 2,
  quarter: 1,
  eighth: 0.5,
  sixteenth: 0.25,
};

let editIdSeq = 0;

function roundBeat(v: number): number {
  return Math.round(v * 10000) / 10000;
}

export function durationTypeToBeats(
  durationType: NoteDurationType,
  dotted: boolean,
): number {
  const base = BASE_BEATS[durationType] ?? 1;
  return roundBeat(dotted ? base * 1.5 : base);
}

function rebuildSongWithTrackNotes(
  song: Song,
  trackId: string,
  rawNextNotes: ScoreNote[],
): Song {
  const measureLen = beatsPerMeasure(song.timeSignature);

  const normalizedNotes: ScoreNote[] = rawNextNotes.map((n, idx) => {
    const startBeat = Math.max(0, roundBeat(n.startBeat));
    const measure = Math.floor((startBeat + 1e-5) / measureLen) + 1;
    const beatInMeasure = Math.max(
      0,
      roundBeat(startBeat - (measure - 1) * measureLen),
    );
    return {
      ...n,
      index: idx,
      startBeat,
      measure,
      beatInMeasure,
    };
  });

  const nextRests = computeRestsFromNotes(normalizedNotes, song.timeSignature);
  const minMidi =
    normalizedNotes.length > 0
      ? Math.min(...normalizedNotes.map((n) => n.midi))
      : 60;
  const maxMidi =
    normalizedNotes.length > 0
      ? Math.max(...normalizedNotes.map((n) => n.midi))
      : 60;

  const nextTracks: SongTrack[] = song.tracks.map((tr) =>
    tr.id === trackId
      ? {
          ...tr,
          notes: normalizedNotes,
          rests: nextRests,
          minMidi,
          maxMidi,
        }
      : tr,
  );

  let maxMeasure = 1;
  for (const tr of nextTracks) {
    for (const n of tr.notes) {
      const endBeat = n.startBeat + Math.max(0.05, n.durationBeats);
      const endMeasure = Math.floor((endBeat - 1e-5) / measureLen) + 1;
      maxMeasure = Math.max(maxMeasure, n.measure, endMeasure);
    }
    for (const r of tr.rests) {
      maxMeasure = Math.max(maxMeasure, r.measure);
    }
  }

  return {
    ...song,
    tracks: nextTracks,
    totalMeasures: maxMeasure,
    isEdited: true,
  };
}

function findTargetTrack(song: Song, trackId: string): SongTrack | undefined {
  return song.tracks.find((tr) => tr.id === trackId) ?? song.tracks[0];
}

/**
 * Shifts a single note's pitch by `deltaSemitones` (e.g. -1, +1, -12, +12),
 * recalculating its key-signature spelling and track min/max range.
 */
export function shiftNotePitch(
  song: Song,
  trackId: string,
  noteIndex: number,
  deltaSemitones: number,
): Song {
  const track = findTargetTrack(song, trackId);
  if (!track || noteIndex < 0 || noteIndex >= track.notes.length) return song;

  const target = track.notes[noteIndex];
  const nextMidi = Math.max(
    MIN_EDIT_MIDI,
    Math.min(MAX_EDIT_MIDI, Math.round(target.midi + deltaSemitones)),
  );
  if (nextMidi === target.midi) return song;

  const spelling = midiToSpelling(nextMidi, song.keySignatureFifths);
  const nextNotes = track.notes.map((n, idx) =>
    idx === noteIndex
      ? {
          ...n,
          midi: nextMidi,
          step: spelling.step,
          alter: spelling.alter,
          octave: spelling.octave,
        }
      : n,
  );

  return rebuildSongWithTrackNotes(song, track.id, nextNotes);
}

/**
 * Updates a note's rhythmic duration (figure + dotted) and ripples subsequent notes
 * cleanly so there are never overlaps or broken barline alignments.
 */
export function setNoteDuration(
  song: Song,
  trackId: string,
  noteIndex: number,
  durationType: NoteDurationType,
  dotted: boolean,
): Song {
  const track = findTargetTrack(song, trackId);
  if (!track || noteIndex < 0 || noteIndex >= track.notes.length) return song;

  const target = track.notes[noteIndex];
  const nextDurationBeats = durationTypeToBeats(durationType, dotted);
  if (
    target.durationType === durationType &&
    target.dotted === dotted &&
    Math.abs(target.durationBeats - nextDurationBeats) < 1e-4
  ) {
    return song;
  }

  const deltaBeats = roundBeat(nextDurationBeats - target.durationBeats);

  const nextNotes = track.notes.map((n, idx) => {
    if (idx === noteIndex) {
      return {
        ...n,
        durationType,
        dotted,
        durationBeats: nextDurationBeats,
      };
    }
    if (idx > noteIndex) {
      return {
        ...n,
        startBeat: Math.max(0, roundBeat(n.startBeat + deltaBeats)),
      };
    }
    return n;
  });

  return rebuildSongWithTrackNotes(song, track.id, nextNotes);
}

/**
 * Updates or clears the lyric syllable attached to a note.
 */
export function setNoteLyric(
  song: Song,
  trackId: string,
  noteIndex: number,
  lyric: string,
): Song {
  const track = findTargetTrack(song, trackId);
  if (!track || noteIndex < 0 || noteIndex >= track.notes.length) return song;

  const cleaned = lyric.trim();
  const nextLyric = cleaned.length > 0 ? cleaned : undefined;
  if (track.notes[noteIndex].lyric === nextLyric) return song;

  const nextNotes = track.notes.map((n, idx) =>
    idx === noteIndex ? { ...n, lyric: nextLyric } : n,
  );

  return rebuildSongWithTrackNotes(song, track.id, nextNotes);
}

/**
 * Inserts a new note right after `afterNoteIndex` (duplicating its pitch & duration)
 * and shifts following notes forward by its duration.
 * If the track is empty, inserts a C4 quarter note at beat 0.
 */
export function insertNoteAfter(
  song: Song,
  trackId: string,
  afterNoteIndex: number,
): { song: Song; insertedIndex: number } {
  const track = findTargetTrack(song, trackId);
  if (!track) return { song, insertedIndex: -1 };

  editIdSeq += 1;
  const newId = `n-ed-${Date.now()}-${editIdSeq}`;

  if (track.notes.length === 0) {
    const spelling = midiToSpelling(60, song.keySignatureFifths);
    const freshNote: ScoreNote = {
      id: newId,
      index: 0,
      midi: 60,
      step: spelling.step,
      alter: spelling.alter,
      octave: spelling.octave,
      startBeat: 0,
      durationBeats: 1,
      measure: 1,
      beatInMeasure: 0,
      durationType: 'quarter',
      dotted: false,
    };
    return {
      song: rebuildSongWithTrackNotes(song, track.id, [freshNote]),
      insertedIndex: 0,
    };
  }

  const safeIdx = Math.max(0, Math.min(track.notes.length - 1, afterNoteIndex));
  const ref = track.notes[safeIdx];
  const insertBeat = roundBeat(ref.startBeat + ref.durationBeats);
  const newNote: ScoreNote = {
    ...ref,
    id: newId,
    startBeat: insertBeat,
    lyric: undefined,
    tiedFromPrev: undefined,
    tiedToNext: undefined,
  };

  const nextNotes: ScoreNote[] = [];
  for (let i = 0; i < track.notes.length; i++) {
    const n = track.notes[i];
    if (i <= safeIdx) {
      nextNotes.push(n);
      if (i === safeIdx) {
        nextNotes.push(newNote);
      }
    } else {
      nextNotes.push({
        ...n,
        startBeat: roundBeat(n.startBeat + newNote.durationBeats),
      });
    }
  }

  return {
    song: rebuildSongWithTrackNotes(song, track.id, nextNotes),
    insertedIndex: safeIdx + 1,
  };
}

/**
 * Deletes a note either by converting its slot into a rest ('rest' — keeps all
 * subsequent measures/beats intact) or by rippling following notes earlier ('ripple').
 */
export function deleteNote(
  song: Song,
  trackId: string,
  noteIndex: number,
  mode: 'rest' | 'ripple',
): { song: Song; nextSelectedIndex: number } {
  const track = findTargetTrack(song, trackId);
  if (!track || noteIndex < 0 || noteIndex >= track.notes.length) {
    return { song, nextSelectedIndex: noteIndex };
  }

  const removed = track.notes[noteIndex];
  const nextNotes: ScoreNote[] = [];

  for (let i = 0; i < track.notes.length; i++) {
    if (i === noteIndex) continue;
    const n = track.notes[i];
    if (mode === 'ripple' && i > noteIndex) {
      nextNotes.push({
        ...n,
        startBeat: Math.max(0, roundBeat(n.startBeat - removed.durationBeats)),
      });
    } else {
      nextNotes.push(n);
    }
  }

  const nextSelectedIndex =
    nextNotes.length === 0 ? -1 : Math.min(noteIndex, nextNotes.length - 1);

  return {
    song: rebuildSongWithTrackNotes(song, track.id, nextNotes),
    nextSelectedIndex,
  };
}

/**
 * Updates editable song-level metadata (title and base BPM).
 */
export function updateSongMetadata(
  song: Song,
  patch: { title?: string; bpm?: number },
): Song {
  let changed = false;
  let nextTitle = song.title;
  let nextBpm = song.bpm;

  if (patch.title !== undefined) {
    const trimmed = patch.title.trim();
    if (trimmed.length > 0 && trimmed !== song.title) {
      nextTitle = trimmed;
      changed = true;
    }
  }

  if (patch.bpm !== undefined && Number.isFinite(patch.bpm)) {
    const clampedBpm = Math.max(
      MIN_EDIT_BPM,
      Math.min(MAX_EDIT_BPM, Math.round(patch.bpm)),
    );
    if (clampedBpm !== song.bpm) {
      nextBpm = clampedBpm;
      changed = true;
    }
  }

  if (!changed) return song;

  return {
    ...song,
    title: nextTitle,
    bpm: nextBpm,
    isEdited: true,
  };
}
