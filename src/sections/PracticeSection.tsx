import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { INPUT_PROFILES, type InputProfile } from '../audio/inputProfiles';
import type { NotationMode, PitchInfo } from '../audio/noteMath';
import type { SignalState } from '../audio/pitchSmoother';
import { sharedSynth } from '../audio/synthEngine';
import type { AudioFrame, TunerError, TunerStatus } from '../audio/useVocalTuner';
import { SheetMusicView } from '../components/SheetMusicView';
import { formatNoteSpelling, getActiveTrack } from '../music/musicTheory';
import type { ScoreNote, Song, SongProgress } from '../music/types';
import {
  createNoteByNoteState,
  getLiveDirection,
  jumpNoteByNote,
  stepNoteByNote,
  type NoteByNoteConfig,
  type NoteByNoteState,
} from '../practice/noteByNoteEngine';
import {
  formatPitchGuidance,
  resolveToleranceCents,
  type TolerancePreset,
} from '../practice/pitchMatch';

export type PracticeMode = 'note-by-note' | 'section' | 'rhythm';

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
  inputProfile,
  micStatus,
  micError,
  signalState,
  pitchInfo,
  onToggleMic,
  onSelectSong,
  onRegisterFrameListener,
  onUpdateProgress,
  onGoToRepertoire,
}: PracticeSectionProps) {
  const track = getActiveTrack(song);
  const profileConfig = INPUT_PROFILES[inputProfile];

  const [mode, setMode] = useState<PracticeMode>('note-by-note');
  const [octaveShift, setOctaveShift] = useState(0);
  const [anyOctave, setAnyOctave] = useState(false);
  const [tolerancePreset, setTolerancePreset] =
    useState<TolerancePreset>('balanced');
  const [showNoteLabels, setShowNoteLabels] = useState(true);
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);

  const [nbnState, setNbnState] = useState<NoteByNoteState>(() =>
    createNoteByNoteState(track.notes),
  );
  const nbnStateRef = useRef<NoteByNoteState>(nbnState);
  nbnStateRef.current = nbnState;

  // Prevent speaker reference tones from triggering microphone hits
  const muteEvalUntilRef = useRef<number>(0);

  const toleranceCents = resolveToleranceCents(tolerancePreset, inputProfile);

  const nbnConfig = useMemo<NoteByNoteConfig>(
    () => ({
      toleranceCents,
      holdConfirmMs: profileConfig.holdConfirmMs,
      holdDropoutGraceMs: profileConfig.holdDropoutGraceMs,
      attackGraceMs: profileConfig.attackGraceMs,
      octaveShift,
      anyOctave,
    }),
    [toleranceCents, profileConfig, octaveShift, anyOctave],
  );
  const nbnConfigRef = useRef(nbnConfig);
  nbnConfigRef.current = nbnConfig;

  const isPreviewRef = useRef(isPlayingPreview);
  isPreviewRef.current = isPlayingPreview;

  // Reset practice state when song or track changes
  useEffect(() => {
    sharedSynth.stopAll();
    setIsPlayingPreview(false);
    const fresh = createNoteByNoteState(track.notes);
    nbnStateRef.current = fresh;
    setNbnState(fresh);
  }, [song.id, track.id, track.notes]);

  useEffect(() => {
    return () => {
      sharedSynth.stopAll();
      onRegisterFrameListener(null);
    };
  }, [onRegisterFrameListener]);

  // Register real-time audio frame handler for Note-by-Note mode
  useEffect(() => {
    if (mode !== 'note-by-note') {
      onRegisterFrameListener(null);
      return;
    }

    onRegisterFrameListener((frame) => {
      if (isPreviewRef.current || frame.timestampMs < muteEvalUntilRef.current) {
        return;
      }

      const res = stepNoteByNote(
        nbnStateRef.current,
        {
          timestampMs: frame.timestampMs,
          midiFloat: frame.midiFloat,
          signalState: frame.signalState,
          onsetDetected: frame.onsetDetected,
        },
        nbnConfigRef.current,
      );

      nbnStateRef.current = res.state;
      setNbnState(res.state);

      if (res.event === 'completed') {
        onUpdateProgress(song.id, { noteByNoteCompleted: true });
      }
    });

    return () => onRegisterFrameListener(null);
  }, [mode, onRegisterFrameListener, onUpdateProgress, song.id]);

  const isListening = micStatus === 'listening';
  const currentNote: ScoreNote | undefined = track.notes[nbnState.currentIndex];
  const liveMidiFloat =
    isListening && signalState === 'active' && pitchInfo
      ? pitchInfo.midiFloat
      : null;

  const playReferenceNote = useCallback(
    (midi: number) => {
      sharedSynth.stopAll();
      setIsPlayingPreview(false);
      // Mute mic evaluation while speaker plays reference note + room decay
      muteEvalUntilRef.current = performance.now() + 820;
      sharedSynth.playNote(midi, 0.65, a4Hz);
    },
    [a4Hz],
  );

  const handleNoteClick = (note: ScoreNote) => {
    playReferenceNote(note.midi + octaveShift * 12);
    const jumped = jumpNoteByNote(nbnStateRef.current, note.index);
    nbnStateRef.current = jumped;
    setNbnState(jumped);
  };

  const handleRestartNbn = () => {
    sharedSynth.stopAll();
    setIsPlayingPreview(false);
    const fresh = createNoteByNoteState(track.notes);
    nbnStateRef.current = fresh;
    setNbnState(fresh);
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
      onNoteStart: (idx) => {
        setNbnState((prev) => ({ ...prev, currentIndex: idx }));
      },
      onComplete: () => {
        setIsPlayingPreview(false);
        muteEvalUntilRef.current = performance.now() + 260;
      },
    });
  };

  const currentNoteLabel = currentNote
    ? formatNoteSpelling(
        currentNote.step,
        currentNote.alter,
        currentNote.octave + octaveShift,
        notation,
      )
    : '';

  const liveDirection = getLiveDirection(nbnState);
  const completedCount = Object.values(nbnState.noteStatuses).filter(
    (s) => s === 'hit',
  ).length;
  const progressPct =
    track.notes.length > 0
      ? Math.round((completedCount / track.notes.length) * 100)
      : 0;
  const firstTryPct =
    track.notes.length > 0
      ? Math.round((nbnState.firstTryHits / track.notes.length) * 100)
      : 100;

  let guidanceText = `Ative o microfone e toque ou cante ${currentNoteLabel}`;
  if (nbnState.completed) {
    guidanceText = `✓ Música concluída! Precisão de 1ª tentativa: ${firstTryPct}%`;
  } else if (!isListening) {
    guidanceText = `Ative o microfone para começar (${currentNoteLabel})`;
  } else if (nbnState.liveState === 'rearticulate') {
    guidanceText = `Repita ${currentNoteLabel} (respire ou ataque a nota novamente)`;
  } else if (nbnState.lastMatch) {
    guidanceText = formatPitchGuidance(
      nbnState.lastMatch,
      currentNoteLabel,
      notation,
    );
    if (nbnState.liveState === 'wrong') {
      guidanceText += ' · corrija para avançar';
    }
  } else {
    guidanceText = `Aguardando ${currentNoteLabel}...`;
  }

  // Clamp deviation bar pointer to [-50, +50] cents (with soft edge clamping for big intervals)
  const rawCentsOff = nbnState.lastMatch?.centsOff ?? null;
  const clampedCents =
    rawCentsOff !== null ? Math.max(-50, Math.min(50, rawCentsOff)) : 0;
  const pointerPercent = 50 + clampedCents;
  const sweetWidthPercent = Math.min(80, toleranceCents * 2);

  return (
    <div className="practice-view">
      {/* Song Selector & Quick Display Options */}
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

          <button
            type="button"
            className={`chip-btn ${anyOctave ? 'active-alt' : ''}`}
            onClick={() => setAnyOctave((v) => !v)}
            title="Aceitar a nota correta em qualquer oitava"
          >
            8ª Livre
          </button>

          {!anyOctave && (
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
          )}
        </div>
      </div>

      {/* 3-Stage Progressive Mode Switcher */}
      <div className="mode-tabs" role="tablist" aria-label="Etapas de treino">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'note-by-note'}
          className={`mode-tab ${mode === 'note-by-note' ? 'active' : ''}`}
          onClick={() => setMode('note-by-note')}
        >
          <span className="mode-step-num">1</span>
          <span>Nota a Nota</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mode === 'section'}
          className={`mode-tab ${mode === 'section' ? 'active' : ''}`}
          onClick={() => setMode('section')}
        >
          <span className="mode-step-num">2</span>
          <span>Por Trechos</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mode === 'rhythm'}
          className={`mode-tab ${mode === 'rhythm' ? 'active' : ''}`}
          onClick={() => setMode('rhythm')}
        >
          <span className="mode-step-num">3</span>
          <span>Tempo &amp; Ritmo</span>
        </button>
      </div>

      {mode === 'note-by-note' ? (
        <>
          {/* Interactive Sheet Music with Focus Opacity Hierarchy */}
          <SheetMusicView
            song={song}
            track={track}
            notation={notation}
            activeNoteIndex={nbnState.currentIndex}
            noteStatuses={nbnState.noteStatuses}
            liveMidiFloat={liveMidiFloat}
            liveDirection={liveDirection}
            holdProgress={nbnState.holdProgress}
            octaveShift={octaveShift}
            showNoteLabels={showNoteLabels}
            onNoteClick={handleNoteClick}
          />

          {/* Live Coaching & Target Deviation Card */}
          <section
            className={`coach-card state-${nbnState.liveState}`}
            data-direction={liveDirection}
          >
            <div className="coach-top-row">
              <div className="focus-target-info">
                <span className="focus-caption">
                  Nota {Math.min(nbnState.currentIndex + 1, track.notes.length)}{' '}
                  de {track.notes.length} · Compasso {currentNote?.measure ?? 1}{' '}
                  · {progressPct}%
                </span>
                <strong className="focus-note-name">
                  {currentNoteLabel}
                  {currentNote?.lyric ? ` · "${currentNote.lyric}"` : ''}
                </strong>
              </div>

              <div className="focus-controls">
                <button
                  type="button"
                  className="btn-secondary compact"
                  disabled={nbnState.currentIndex <= 0}
                  onClick={() => {
                    const prev = jumpNoteByNote(
                      nbnStateRef.current,
                      nbnStateRef.current.currentIndex - 1,
                    );
                    nbnStateRef.current = prev;
                    setNbnState(prev);
                  }}
                  aria-label="Nota anterior"
                >
                  ←
                </button>
                {currentNote && (
                  <button
                    type="button"
                    className="btn-secondary compact"
                    onClick={() =>
                      playReferenceNote(currentNote.midi + octaveShift * 12)
                    }
                  >
                    ♪ Ouvir
                  </button>
                )}
                <button
                  type="button"
                  className="btn-secondary compact"
                  disabled={nbnState.currentIndex >= track.notes.length - 1}
                  onClick={() => {
                    const next = jumpNoteByNote(
                      nbnStateRef.current,
                      nbnStateRef.current.currentIndex + 1,
                    );
                    nbnStateRef.current = next;
                    setNbnState(next);
                  }}
                  aria-label="Pular para próxima nota"
                >
                  →
                </button>
              </div>
            </div>

            {/* Guidance Banner */}
            <div className={`guidance-pill state-${nbnState.liveState}`}>
              {guidanceText}
            </div>

            {/* Compact Target Pitch Meter */}
            <div className="mini-meter-wrap" aria-label="Desvio da nota alvo">
              <span className="mini-meter-side">♭</span>
              <div className="mini-meter-track">
                <div
                  className="mini-meter-sweet"
                  style={{ width: `${sweetWidthPercent}%` }}
                />
                <div className="mini-meter-zero" />
                {rawCentsOff !== null && (
                  <div
                    className={`mini-meter-dot dir-${liveDirection}`}
                    style={{ left: `${pointerPercent}%` }}
                  />
                )}
              </div>
              <span className="mini-meter-side">♯</span>
            </div>

            {/* Calibration & Progress Strip */}
            <div className="coach-footer-row">
              <div className="tolerance-group" role="group" aria-label="Precisão exigida">
                {(['relaxed', 'balanced', 'strict'] as const).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`tol-btn ${tolerancePreset === preset ? 'active' : ''}`}
                    onClick={() => setTolerancePreset(preset)}
                  >
                    {preset === 'relaxed'
                      ? 'Livre ±35¢'
                      : preset === 'strict'
                        ? 'Rigoroso ±12¢'
                        : `Padrão ±${profileConfig.defaultToleranceCents}¢`}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className="chip-btn"
                onClick={handleRestartNbn}
              >
                ↺ Reiniciar
              </button>
            </div>
          </section>

          {/* Completion Summary Card */}
          {nbnState.completed && (
            <section className="completion-card">
              <div className="completion-copy">
                <strong>Etapa 1 concluída!</strong>
                <span>
                  {track.notes.length} notas afinadas ·{' '}
                  <strong>{firstTryPct}%</strong> de primeira ({nbnState.totalErrors}{' '}
                  {nbnState.totalErrors === 1 ? 'ajuste' : 'ajustes'}).
                </span>
              </div>
              <div className="completion-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleRestartNbn}
                >
                  Repetir
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => setMode('section')}
                >
                  Etapa 2: Trechos →
                </button>
              </div>
            </section>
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
              {isPlayingPreview ? '■ Parar melodia' : '▶ Ouvir melodia'}
            </button>

            <button
              type="button"
              className={`btn-primary ${isListening ? 'mic-active' : ''}`}
              onClick={onToggleMic}
            >
              {isListening ? 'Pausar Microfone' : 'Ativar Microfone'}
            </button>
          </div>
        </>
      ) : (
        <section className="section-placeholder-card">
          <h2>
            {mode === 'section'
              ? 'Etapa 2 — Treino por Trechos'
              : 'Etapa 3 — Validação de Tempo e Ritmo'}
          </h2>
          <p>
            {mode === 'section'
              ? 'Isolamento de compassos e validação de sequência limpa entrando na próxima entrega.'
              : 'Metrônomo, andamento ajustável e validação completa de altura + entrada + duração entrando logo em seguida.'}
          </p>
        </section>
      )}
    </div>
  );
}
