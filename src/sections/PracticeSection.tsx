import { useEffect, useState } from 'react';
import type { InputProfile } from '../audio/inputProfiles';
import type { NotationMode, PitchInfo } from '../audio/noteMath';
import type { SignalState } from '../audio/pitchSmoother';
import { sharedSynth } from '../audio/synthEngine';
import type { AudioFrame, TunerError, TunerStatus } from '../audio/useVocalTuner';
import { SheetMusicView } from '../components/SheetMusicView';
import { formatNoteSpelling, getActiveTrack } from '../music/musicTheory';
import type { ScoreNote, Song, SongProgress } from '../music/types';

interface PracticeSectionProps {
  songs: Song[];
  song: Song;
  notation: NotationMode;
  a4Hz: number;
  inputProfile: InputProfile;
  micStatus: TunerStatus;
  micError: TunerError | null;
  signalState: SignalState;
  pitchInfo: PitchInfo | null;
  onToggleMic: () => void;
  onSelectSong: (songId: string) => void;
  onRegisterFrameListener: (fn: ((frame: AudioFrame) => void) | null) => void;
  onUpdateProgress: (songId: string, patch: Partial<SongProgress>) => void;
  onGoToRepertoire: () => void;
}

export function PracticeSection({
  songs,
  song,
  notation,
  a4Hz,
  micStatus,
  micError,
  signalState,
  pitchInfo,
  onToggleMic,
  onSelectSong,
  onRegisterFrameListener,
  onGoToRepertoire,
}: PracticeSectionProps) {
  const track = getActiveTrack(song);
  const [activeIndex, setActiveIndex] = useState(0);
  const [octaveShift, setOctaveShift] = useState(0);
  const [showNoteLabels, setShowNoteLabels] = useState(true);
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);

  // Reset cursor when song or track changes
  useEffect(() => {
    sharedSynth.stopAll();
    setIsPlayingPreview(false);
    setActiveIndex(0);
    onRegisterFrameListener(null);
  }, [song.id, track.id, onRegisterFrameListener]);

  useEffect(() => {
    return () => {
      sharedSynth.stopAll();
      onRegisterFrameListener(null);
    };
  }, [onRegisterFrameListener]);

  const currentNote: ScoreNote | undefined = track.notes[activeIndex];
  const isListening = micStatus === 'listening';
  const liveMidiFloat =
    isListening && signalState === 'active' && pitchInfo
      ? pitchInfo.midiFloat
      : null;

  const targetMidi = currentNote ? currentNote.midi + octaveShift * 12 : null;
  const liveDirection =
    liveMidiFloat !== null && targetMidi !== null
      ? Math.abs((liveMidiFloat - targetMidi) * 100) <= 25
        ? 'in-tune'
        : liveMidiFloat < targetMidi
          ? 'flat'
          : 'sharp'
      : 'idle';

  const handleNoteClick = (note: ScoreNote) => {
    sharedSynth.stopAll();
    setIsPlayingPreview(false);
    setActiveIndex(note.index);
    sharedSynth.playNote(note.midi + octaveShift * 12, 0.7, a4Hz);
  };

  const handleTogglePreview = () => {
    if (isPlayingPreview) {
      sharedSynth.stopAll();
      setIsPlayingPreview(false);
      return;
    }

    const secPerBeat = 60 / Math.max(30, song.bpm);
    const seq = track.notes.map((n) => ({
      index: n.index,
      midi: n.midi + octaveShift * 12,
      startSec: n.startBeat * secPerBeat,
      durationSec: n.durationBeats * secPerBeat,
    }));

    setIsPlayingPreview(true);
    sharedSynth.playSequence(seq, {
      a4Hz,
      onNoteStart: (idx) => setActiveIndex(idx),
      onComplete: () => setIsPlayingPreview(false),
    });
  };

  return (
    <div className="practice-view">
      <div className="practice-header">
        <div className="practice-song-picker">
          <select
            aria-label="Selecionar música para treino"
            value={song.id}
            onChange={(e) => onSelectSong(e.target.value)}
          >
            {songs.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="chip-btn"
            onClick={onGoToRepertoire}
            title="Importar nova música"
          >
            + Importar
          </button>
        </div>

        <div className="practice-quick-toggles">
          <button
            type="button"
            className={`chip-btn ${showNoteLabels ? 'active' : ''}`}
            onClick={() => setShowNoteLabels((v) => !v)}
            title="Mostrar ou ocultar nomes das notas"
          >
            Nomes
          </button>

          <div className="octave-stepper" aria-label="Transposição de oitava">
            <button
              type="button"
              onClick={() => setOctaveShift((v) => Math.max(-2, v - 1))}
              disabled={octaveShift <= -2}
              aria-label="Diminuir uma oitava"
            >
              −8ª
            </button>
            <span className="octave-label">
              {octaveShift === 0
                ? '0 oct'
                : `${octaveShift > 0 ? '+' : ''}${octaveShift} oct`}
            </span>
            <button
              type="button"
              onClick={() => setOctaveShift((v) => Math.min(2, v + 1))}
              disabled={octaveShift >= 2}
              aria-label="Aumentar uma oitava"
            >
              +8ª
            </button>
          </div>
        </div>
      </div>

      {/* Interactive Sheet Music with Focus Opacity Hierarchy */}
      <SheetMusicView
        song={song}
        track={track}
        notation={notation}
        activeNoteIndex={activeIndex}
        liveMidiFloat={liveMidiFloat}
        liveDirection={liveDirection}
        octaveShift={octaveShift}
        showNoteLabels={showNoteLabels}
        onNoteClick={handleNoteClick}
      />

      {/* Target Note Focus Summary & Navigation */}
      {currentNote && (
        <div className="practice-focus-bar">
          <div className="focus-target-info">
            <span className="focus-caption">
              Nota {activeIndex + 1} de {track.notes.length} · Compasso{' '}
              {currentNote.measure}
            </span>
            <strong className="focus-note-name">
              {formatNoteSpelling(
                currentNote.step,
                currentNote.alter,
                currentNote.octave + octaveShift,
                notation,
              )}
              {currentNote.lyric ? ` · "${currentNote.lyric}"` : ''}
            </strong>
          </div>

          <div className="focus-controls">
            <button
              type="button"
              className="btn-secondary"
              disabled={activeIndex <= 0}
              onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
              aria-label="Nota anterior"
            >
              ←
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() =>
                sharedSynth.playNote(
                  currentNote.midi + octaveShift * 12,
                  0.7,
                  a4Hz,
                )
              }
            >
              ♪ Ouvir nota
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={activeIndex >= track.notes.length - 1}
              onClick={() =>
                setActiveIndex((i) => Math.min(track.notes.length - 1, i + 1))
              }
              aria-label="Próxima nota"
            >
              →
            </button>
          </div>
        </div>
      )}

      {micError && (
        <div className="error-banner" role="alert">
          {micError.message}
        </div>
      )}

      <div className="practice-action-row">
        <button
          type="button"
          className={`btn-secondary ${isPlayingPreview ? 'playing' : ''}`}
          onClick={handleTogglePreview}
        >
          {isPlayingPreview ? '■ Parar música' : '▶ Ouvir melodia'}
        </button>

        <button
          type="button"
          className={`btn-primary ${isListening ? 'mic-active' : ''}`}
          onClick={onToggleMic}
        >
          {isListening ? 'Pausar Microfone' : 'Ativar Microfone'}
        </button>
      </div>
    </div>
  );
}
