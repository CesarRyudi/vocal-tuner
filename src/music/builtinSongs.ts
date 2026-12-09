import {
  beatsPerMeasure,
  computeRestsFromNotes,
  inferClef,
  midiToSpelling,
  pitchToMidi,
  quantizeDurationToType,
} from './musicTheory';
import type { NoteStep, ScoreNote, Song, TimeSignature } from './types';

interface CompactNote {
  step: NoteStep;
  alter?: -1 | 0 | 1;
  octave: number;
  dur: number;
  lyric?: string;
  restBefore?: number;
}

function buildBuiltinSong(spec: {
  id: string;
  title: string;
  composer: string;
  bpm: number;
  timeSignature: TimeSignature;
  keySignatureFifths: number;
  trackName: string;
  items: CompactNote[];
}): Song {
  const measureLen = beatsPerMeasure(spec.timeSignature);
  const notes: ScoreNote[] = [];
  let cursor = 0;

  for (const item of spec.items) {
    if (item.restBefore) {
      cursor += item.restBefore;
    }
    const alter = item.alter ?? 0;
    const midi = pitchToMidi(item.step, alter, item.octave);
    const measureIdx = Math.floor(cursor / measureLen);
    const beatInMeasure = Number((cursor - measureIdx * measureLen).toFixed(4));
    const { durationType, dotted } = quantizeDurationToType(item.dur);

    notes.push({
      id: `${spec.id}-n-${notes.length}`,
      index: notes.length,
      midi,
      step: item.step,
      alter,
      octave: item.octave,
      startBeat: Number(cursor.toFixed(4)),
      durationBeats: item.dur,
      measure: measureIdx + 1,
      beatInMeasure,
      durationType,
      dotted,
      lyric: item.lyric,
    });

    cursor += item.dur;
  }

  const rests = computeRestsFromNotes(notes, spec.timeSignature);
  const midis = notes.map((n) => n.midi);
  const totalMeasures = Math.max(1, ...notes.map((n) => n.measure));

  // Sanity helper ensures spelling helper is exercised consistently
  void midiToSpelling;

  return {
    id: spec.id,
    title: spec.title,
    composer: spec.composer,
    sourceFormat: 'builtin',
    bpm: spec.bpm,
    timeSignature: spec.timeSignature,
    keySignatureFifths: spec.keySignatureFifths,
    tracks: [
      {
        id: 'melody',
        name: spec.trackName,
        clef: inferClef(notes),
        notes,
        rests,
        minMidi: Math.min(...midis),
        maxMidi: Math.max(...midis),
      },
    ],
    activeTrackId: 'melody',
    totalMeasures,
    createdAt: 0,
  };
}

export const BUILTIN_SONGS: Song[] = [
  buildBuiltinSong({
    id: 'builtin-c-major-scale',
    title: 'Escala de Dó Maior (Aquecimento)',
    composer: 'Exercício Base',
    bpm: 80,
    timeSignature: { beats: 4, beatType: 4 },
    keySignatureFifths: 0,
    trackName: 'Melodia (Voz / Instrumento)',
    items: [
      { step: 'C', octave: 4, dur: 1, lyric: 'Dó' },
      { step: 'D', octave: 4, dur: 1, lyric: 'Ré' },
      { step: 'E', octave: 4, dur: 1, lyric: 'Mi' },
      { step: 'F', octave: 4, dur: 1, lyric: 'Fá' },
      { step: 'G', octave: 4, dur: 1, lyric: 'Sol' },
      { step: 'A', octave: 4, dur: 1, lyric: 'Lá' },
      { step: 'B', octave: 4, dur: 1, lyric: 'Si' },
      { step: 'C', octave: 5, dur: 1, lyric: 'Dó' },
    ],
  }),
  buildBuiltinSong({
    id: 'builtin-ode-to-joy',
    title: 'Ode à Alegria (Tema)',
    composer: 'L. van Beethoven',
    bpm: 96,
    timeSignature: { beats: 4, beatType: 4 },
    keySignatureFifths: 0,
    trackName: 'Melodia Principal',
    items: [
      // Compasso 1
      { step: 'E', octave: 4, dur: 1 },
      { step: 'E', octave: 4, dur: 1 },
      { step: 'F', octave: 4, dur: 1 },
      { step: 'G', octave: 4, dur: 1 },
      // Compasso 2
      { step: 'G', octave: 4, dur: 1 },
      { step: 'F', octave: 4, dur: 1 },
      { step: 'E', octave: 4, dur: 1 },
      { step: 'D', octave: 4, dur: 1 },
      // Compasso 3
      { step: 'C', octave: 4, dur: 1 },
      { step: 'C', octave: 4, dur: 1 },
      { step: 'D', octave: 4, dur: 1 },
      { step: 'E', octave: 4, dur: 1 },
      // Compasso 4
      { step: 'E', octave: 4, dur: 1.5 },
      { step: 'D', octave: 4, dur: 0.5 },
      { step: 'D', octave: 4, dur: 2 },
      // Compasso 5
      { step: 'E', octave: 4, dur: 1 },
      { step: 'E', octave: 4, dur: 1 },
      { step: 'F', octave: 4, dur: 1 },
      { step: 'G', octave: 4, dur: 1 },
      // Compasso 6
      { step: 'G', octave: 4, dur: 1 },
      { step: 'F', octave: 4, dur: 1 },
      { step: 'E', octave: 4, dur: 1 },
      { step: 'D', octave: 4, dur: 1 },
      // Compasso 7
      { step: 'C', octave: 4, dur: 1 },
      { step: 'C', octave: 4, dur: 1 },
      { step: 'D', octave: 4, dur: 1 },
      { step: 'E', octave: 4, dur: 1 },
      // Compasso 8
      { step: 'D', octave: 4, dur: 1.5 },
      { step: 'C', octave: 4, dur: 0.5 },
      { step: 'C', octave: 4, dur: 2 },
    ],
  }),
  buildBuiltinSong({
    id: 'builtin-happy-birthday',
    title: 'Parabéns pra Você',
    composer: 'Tradicional',
    bpm: 92,
    timeSignature: { beats: 3, beatType: 4 },
    keySignatureFifths: -1, // F Major (Bb)
    trackName: 'Voz Principal',
    items: [
      // Compasso 1 (anacruse simplificada para alinhamento didático)
      { step: 'C', octave: 4, dur: 0.5, lyric: 'Pa-' },
      { step: 'C', octave: 4, dur: 0.5, lyric: 'ra-' },
      { step: 'D', octave: 4, dur: 1, lyric: 'béns' },
      { step: 'C', octave: 4, dur: 1, lyric: 'pra' },
      // Compasso 2
      { step: 'F', octave: 4, dur: 1, lyric: 'vo-' },
      { step: 'E', octave: 4, dur: 2, lyric: 'cê' },
      // Compasso 3
      { step: 'C', octave: 4, dur: 0.5, lyric: 'Nes-' },
      { step: 'C', octave: 4, dur: 0.5, lyric: 'ta' },
      { step: 'D', octave: 4, dur: 1, lyric: 'da-' },
      { step: 'C', octave: 4, dur: 1, lyric: 'ta' },
      // Compasso 4
      { step: 'G', octave: 4, dur: 1, lyric: 'que-' },
      { step: 'F', octave: 4, dur: 2, lyric: 'ri-' },
      // Compasso 5
      { step: 'C', octave: 4, dur: 0.5, lyric: 'Mui-' },
      { step: 'C', octave: 4, dur: 0.5, lyric: 'tas' },
      { step: 'C', octave: 5, dur: 1, lyric: 'fe-' },
      { step: 'A', octave: 4, dur: 1, lyric: 'li-' },
      // Compasso 6
      { step: 'F', octave: 4, dur: 1, lyric: 'ci-' },
      { step: 'E', octave: 4, dur: 1, lyric: 'da-' },
      { step: 'D', octave: 4, dur: 1, lyric: 'des' },
      // Compasso 7
      { step: 'B', alter: -1, octave: 4, dur: 0.5, lyric: 'Mui-' },
      { step: 'B', alter: -1, octave: 4, dur: 0.5, lyric: 'tos' },
      { step: 'A', octave: 4, dur: 1, lyric: 'a-' },
      { step: 'F', octave: 4, dur: 1, lyric: 'nos' },
      // Compasso 8
      { step: 'G', octave: 4, dur: 1, lyric: 'de' },
      { step: 'F', octave: 4, dur: 2, lyric: 'vi-da' },
    ],
  }),
];
