export type ClefType = 'treble' | 'bass';

export type NoteStep = 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';

export type NoteDurationType =
  | 'whole'
  | 'half'
  | 'quarter'
  | 'eighth'
  | 'sixteenth';

export interface TimeSignature {
  beats: number;
  beatType: number;
}

export interface ScoreNote {
  id: string;
  index: number;
  midi: number;
  step: NoteStep;
  alter: -1 | 0 | 1;
  octave: number;
  /** Beat offset from start of song (in quarter-note beats). */
  startBeat: number;
  /** Duration in quarter-note beats. */
  durationBeats: number;
  /** 1-based measure number. */
  measure: number;
  /** 0-based beat offset inside the measure (in quarter-note beats). */
  beatInMeasure: number;
  durationType: NoteDurationType;
  dotted: boolean;
  lyric?: string;
  tiedFromPrev?: boolean;
  tiedToNext?: boolean;
}

export interface ScoreRest {
  id: string;
  measure: number;
  beatInMeasure: number;
  startBeat: number;
  durationBeats: number;
  durationType: NoteDurationType;
  dotted: boolean;
}

export interface SongTrack {
  id: string;
  name: string;
  clef: ClefType;
  notes: ScoreNote[];
  rests: ScoreRest[];
  minMidi: number;
  maxMidi: number;
}

export interface SongProgress {
  noteByNoteCompleted?: boolean;
  masteredSections?: string[];
  bestRhythmScore?: number;
  lastPracticedAt?: number;
}

export interface SongTransposition {
  /** Octave shift (-2 .. +2), essential for male/female vocal ranges and transposing instruments. */
  octaveShift: number;
  /** Fine key shift in semitones (-11 .. +11; 2 semitones = 1 whole tone). */
  semitoneShift: number;
}

export interface Song {
  id: string;
  title: string;
  composer?: string;
  sourceFormat: 'midi' | 'musicxml' | 'builtin';
  fileName?: string;
  bpm: number;
  timeSignature: TimeSignature;
  /** Circle of fifths: -7 (Cb) .. 0 (C) .. +7 (C#). */
  keySignatureFifths: number;
  tracks: SongTrack[];
  activeTrackId: string;
  totalMeasures: number;
  createdAt: number;
  progress?: SongProgress;
  transpose?: SongTransposition;
  isEdited?: boolean;
}
