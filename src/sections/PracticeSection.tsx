import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { INPUT_PROFILES, type InputProfile } from '../audio/inputProfiles';
import {
  formatMidiNote,
  type NotationMode,
  type PitchInfo,
} from '../audio/noteMath';
import type { SignalState } from '../audio/pitchSmoother';
import { sharedSynth } from '../audio/synthEngine';
import type { AudioFrame, TunerError, TunerStatus } from '../audio/useVocalTuner';
import {
  type MeasureRange,
  SheetMusicView,
} from '../components/SheetMusicView';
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
import {
  buildSuggestedSections,
  createSectionPracticeState,
  formatSectionKey,
  stepSectionPractice,
  type SectionConfig,
  type SectionPracticeState,
} from '../practice/sectionEngine';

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

  // Stage 1 (Note-by-Note) state
  const [nbnState, setNbnState] = useState<NoteByNoteState>(() =>
    createNoteByNoteState(track.notes),
  );
  const nbnStateRef = useRef<NoteByNoteState>(nbnState);
  nbnStateRef.current = nbnState;

  // Stage 2 (Section) state
  const suggestedSections = useMemo(
    () => buildSuggestedSections(song.totalMeasures),
    [song.totalMeasures],
  );
  const [sectionRange, setSectionRange] = useState<MeasureRange>(
    () => suggestedSections[0]?.range ?? { startMeasure: 1, endMeasure: 1 },
  );
  const [secState, setSecState] = useState<SectionPracticeState>(() =>
    createSectionPracticeState(
      track.notes,
      suggestedSections[0]?.range ?? { startMeasure: 1, endMeasure: 1 },
    ),
  );
  const secStateRef = useRef<SectionPracticeState>(secState);
  secStateRef.current = secState;

  // Prevent speaker reference tones from triggering microphone hits
  const muteEvalUntilRef = useRef<number>(0);

  const toleranceCents = resolveToleranceCents(tolerancePreset, inputProfile);

  const practiceConfig = useMemo<NoteByNoteConfig & SectionConfig>(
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
  const practiceConfigRef = useRef(practiceConfig);
  practiceConfigRef.current = practiceConfig;

  const isPreviewRef = useRef(isPlayingPreview);
  isPreviewRef.current = isPlayingPreview;

  // Reset states when song or track changes
  useEffect(() => {
    sharedSynth.stopAll();
    setIsPlayingPreview(false);

    const freshNbn = createNoteByNoteState(track.notes);
    nbnStateRef.current = freshNbn;
    setNbnState(freshNbn);

    const initialRange = buildSuggestedSections(song.totalMeasures)[0]?.range ?? {
      startMeasure: 1,
      endMeasure: 1,
    };
    setSectionRange(initialRange);
    const freshSec = createSectionPracticeState(track.notes, initialRange);
    secStateRef.current = freshSec;
    setSecState(freshSec);
  }, [song.id, song.totalMeasures, track.id, track.notes]);

  useEffect(() => {
    return () => {
      sharedSynth.stopAll();
      onRegisterFrameListener(null);
    };
  }, [onRegisterFrameListener]);

  const applySectionRange = useCallback(
    (nextRange: MeasureRange) => {
      sharedSynth.stopAll();
      setIsPlayingPreview(false);
      const clamped: MeasureRange = {
        startMeasure: Math.max(
          1,
          Math.min(song.totalMeasures, Math.min(nextRange.startMeasure, nextRange.endMeasure)),
        ),
        endMeasure: Math.max(
          1,
          Math.min(song.totalMeasures, Math.max(nextRange.startMeasure, nextRange.endMeasure)),
        ),
      };
      setSectionRange(clamped);
      const fresh = createSectionPracticeState(track.notes, clamped);
      secStateRef.current = fresh;
      setSecState(fresh);
    },
    [song.totalMeasures, track.notes],
  );

  // Register real-time audio frame handler for active training mode
  useEffect(() => {
    if (mode === 'note-by-note') {
      onRegisterFrameListener((frame) => {
        if (
          isPreviewRef.current ||
          frame.timestampMs < muteEvalUntilRef.current
        ) {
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
          practiceConfigRef.current,
        );

        nbnStateRef.current = res.state;
        setNbnState(res.state);

        if (res.event === 'completed') {
          onUpdateProgress(song.id, { noteByNoteCompleted: true });
        }
      });
      return () => onRegisterFrameListener(null);
    }

    if (mode === 'section') {
      onRegisterFrameListener((frame) => {
        if (
          isPreviewRef.current ||
          frame.timestampMs < muteEvalUntilRef.current
        ) {
          return;
        }

        const res = stepSectionPractice(
          secStateRef.current,
          {
            timestampMs: frame.timestampMs,
            midiFloat: frame.midiFloat,
            signalState: frame.signalState,
            onsetDetected: frame.onsetDetected,
          },
          practiceConfigRef.current,
        );

        secStateRef.current = res.state;
        setSecState(res.state);

        if (res.event === 'section-passed') {
          onUpdateProgress(song.id, {
            masteredSections: [res.state.sectionKey],
          });
        }
      });
      return () => onRegisterFrameListener(null);
    }

    onRegisterFrameListener(null);
    return undefined;
  }, [mode, onRegisterFrameListener, onUpdateProgress, song.id]);

  const isListening = micStatus === 'listening';
  const liveMidiFloat =
    isListening && signalState === 'active' && pitchInfo
      ? pitchInfo.midiFloat
      : null;

  const playReferenceNote = useCallback(
    (midi: number) => {
      sharedSynth.stopAll();
      setIsPlayingPreview(false);
      muteEvalUntilRef.current = performance.now() + 820;
      sharedSynth.playNote(midi, 0.65, a4Hz);
    },
    [a4Hz],
  );

  const handleRestartNbn = () => {
    sharedSynth.stopAll();
    setIsPlayingPreview(false);
    const fresh = createNoteByNoteState(track.notes);
    nbnStateRef.current = fresh;
    setNbnState(fresh);
  };

  const handleRestartSection = () => {
    sharedSynth.stopAll();
    setIsPlayingPreview(false);
    const fresh = createSectionPracticeState(track.notes, sectionRange);
    secStateRef.current = fresh;
    setSecState(fresh);
  };

  const handleTogglePreview = () => {
    if (isPlayingPreview) {
      sharedSynth.stopAll();
      setIsPlayingPreview(false);
      return;
    }

    const sourceNotes =
      mode === 'section' ? secState.sectionNotes : track.notes;
    if (sourceNotes.length === 0) return;

    const secPerBeat = 60 / Math.max(30, song.bpm);
    const seq = sourceNotes.map((n, localIdx) => ({
      index: mode === 'section' ? localIdx : n.index,
      midi: n.midi + octaveShift * 12,
      startSec: n.startBeat * secPerBeat,
      durationSec: n.durationBeats * secPerBeat,
    }));

    setIsPlayingPreview(true);
    sharedSynth.playSequence(seq, {
      a4Hz,
      onNoteStart: (idx) => {
        if (mode === 'section') {
          setSecState((prev) => ({ ...prev, position: idx }));
        } else {
          setNbnState((prev) => ({ ...prev, currentIndex: idx }));
        }
      },
      onComplete: () => {
        setIsPlayingPreview(false);
        muteEvalUntilRef.current = performance.now() + 260;
      },
    });
  };

  // Resolve active note, guidance, and visual props per active mode
  const isSectionMode = mode === 'section';
  const activeScoreNote: ScoreNote | undefined = isSectionMode
    ? secState.sectionNotes[secState.position]
    : track.notes[nbnState.currentIndex];

  const sheetActiveNoteIndex = activeScoreNote ? activeScoreNote.index : -1;
  const sheetNoteStatuses = isSectionMode
    ? secState.noteStatuses
    : nbnState.noteStatuses;
  const sheetHoldProgress = isSectionMode
    ? secState.holdProgress
    : nbnState.holdProgress;
  const activeMatch = isSectionMode ? secState.lastMatch : nbnState.lastMatch;
  const activeDirection = isSectionMode
    ? activeMatch?.direction ?? 'idle'
    : getLiveDirection(nbnState);

  const currentNoteLabel = activeScoreNote
    ? formatNoteSpelling(
        activeScoreNote.step,
        activeScoreNote.alter,
        activeScoreNote.octave + octaveShift,
        notation,
      )
    : '';

  const masteredSet = useMemo(
    () => new Set(song.progress?.masteredSections ?? []),
    [song.progress?.masteredSections],
  );

  // Build guidance text & visual tone
  let coachTone = 'waiting';
  let guidanceText = '';

  if (mode === 'note-by-note') {
    coachTone = nbnState.liveState;
    const firstTryPct =
      track.notes.length > 0
        ? Math.round((nbnState.firstTryHits / track.notes.length) * 100)
        : 100;

    if (nbnState.completed) {
      guidanceText = `✓ Etapa 1 concluída! Precisão de 1ª tentativa: ${firstTryPct}%`;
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
  } else if (mode === 'section') {
    coachTone =
      secState.liveState === 'resetting'
        ? 'wrong'
        : secState.liveState === 'passed'
          ? 'completed'
          : secState.liveState;

    if (secState.sectionNotes.length === 0) {
      guidanceText = 'Este intervalo de compassos não possui notas — escolha outro trecho.';
    } else if (secState.passed) {
      guidanceText = `✓ Trecho dominado sem erros (${secState.sectionNotes.length}/${secState.sectionNotes.length} notas em sequência)!`;
    } else if (secState.liveState === 'resetting' && secState.lastError) {
      const expLabel = formatNoteSpelling(
        secState.lastError.expectedNote.step,
        secState.lastError.expectedNote.alter,
        secState.lastError.expectedNote.octave + octaveShift,
        notation,
      );
      const heardLabel = formatMidiNote(
        secState.lastError.detectedMidi,
        notation,
      ).full;
      guidanceText = `✗ Erro em ${expLabel} (ouviu ${heardLabel}) — voltando ao início do trecho...`;
    } else if (!isListening) {
      guidanceText = `Ative o microfone para tocar o trecho em sequência (${secState.sectionNotes.length} notas)`;
    } else if (secState.liveState === 'rearticulate') {
      guidanceText = `Repita ${currentNoteLabel} para manter a sequência`;
    } else if (secState.lastMatch) {
      guidanceText = formatPitchGuidance(
        secState.lastMatch,
        currentNoteLabel,
        notation,
      );
    } else {
      guidanceText = `Sequência ${secState.currentStreak}/${secState.sectionNotes.length} · aguardando ${currentNoteLabel}...`;
    }
  }

  const rawCentsOff = activeMatch?.centsOff ?? null;
  const clampedCents =
    rawCentsOff !== null ? Math.max(-50, Math.min(50, rawCentsOff)) : 0;
  const pointerPercent = 50 + clampedCents;
  const sweetWidthPercent = Math.min(80, toleranceCents * 2);

  const nbnCompletedCount = Object.values(nbnState.noteStatuses).filter(
    (s) => s === 'hit',
  ).length;
  const nbnProgressPct =
    track.notes.length > 0
      ? Math.round((nbnCompletedCount / track.notes.length) * 100)
      : 0;
  const nbnFirstTryPct =
    track.notes.length > 0
      ? Math.round((nbnState.firstTryHits / track.notes.length) * 100)
      : 100;

  const currentSuggestedIdx = suggestedSections.findIndex(
    (s) => s.id === formatSectionKey(sectionRange),
  );
  const nextSuggestedSection =
    currentSuggestedIdx >= 0 &&
    currentSuggestedIdx < suggestedSections.length - 1
      ? suggestedSections[currentSuggestedIdx + 1]
      : null;

  const handleNoteClick = (note: ScoreNote) => {
    playReferenceNote(note.midi + octaveShift * 12);
    if (mode === 'note-by-note') {
      const jumped = jumpNoteByNote(nbnStateRef.current, note.index);
      nbnStateRef.current = jumped;
      setNbnState(jumped);
    }
  };

  const handleMeasureClick = (measureNum: number) => {
    if (mode !== 'section') return;
    // Quick measure range selection on the staff
    if (measureNum < sectionRange.startMeasure) {
      applySectionRange({
        startMeasure: measureNum,
        endMeasure: sectionRange.endMeasure,
      });
    } else if (measureNum > sectionRange.endMeasure) {
      applySectionRange({
        startMeasure: sectionRange.startMeasure,
        endMeasure: measureNum,
      });
    } else {
      applySectionRange({ startMeasure: measureNum, endMeasure: measureNum });
    }
  };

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
          onClick={() => {
            sharedSynth.stopAll();
            setIsPlayingPreview(false);
            setMode('note-by-note');
          }}
        >
          <span className="mode-step-num">1</span>
          <span>Nota a Nota</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mode === 'section'}
          className={`mode-tab ${mode === 'section' ? 'active' : ''}`}
          onClick={() => {
            sharedSynth.stopAll();
            setIsPlayingPreview(false);
            setMode('section');
          }}
        >
          <span className="mode-step-num">2</span>
          <span>Por Trechos</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mode === 'rhythm'}
          className={`mode-tab ${mode === 'rhythm' ? 'active' : ''}`}
          onClick={() => {
            sharedSynth.stopAll();
            setIsPlayingPreview(false);
            setMode('rhythm');
          }}
        >
          <span className="mode-step-num">3</span>
          <span>Tempo &amp; Ritmo</span>
        </button>
      </div>

      {mode === 'note-by-note' || mode === 'section' ? (
        <>
          {/* Section Picker Controls (Mode 2) */}
          {mode === 'section' && (
            <section className="section-picker-card">
              <div className="section-chips-row">
                {suggestedSections.map((sec) => {
                  const isCurrent = sec.id === formatSectionKey(sectionRange);
                  const isMastered = masteredSet.has(sec.id);
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      className={`section-chip ${isCurrent ? 'active' : ''} ${isMastered ? 'mastered' : ''}`}
                      onClick={() => applySectionRange(sec.range)}
                    >
                      {isMastered && <span aria-hidden="true">✓</span>}
                      <span>{sec.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="section-range-custom">
                <label>
                  <span>Do compasso</span>
                  <select
                    value={sectionRange.startMeasure}
                    onChange={(e) =>
                      applySectionRange({
                        startMeasure: Number(e.target.value),
                        endMeasure: Math.max(
                          Number(e.target.value),
                          sectionRange.endMeasure,
                        ),
                      })
                    }
                  >
                    {Array.from(
                      { length: song.totalMeasures },
                      (_, i) => i + 1,
                    ).map((m) => (
                      <option key={m} value={m}>
                        Comp. {m}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  <span>até</span>
                  <select
                    value={sectionRange.endMeasure}
                    onChange={(e) =>
                      applySectionRange({
                        startMeasure: Math.min(
                          sectionRange.startMeasure,
                          Number(e.target.value),
                        ),
                        endMeasure: Number(e.target.value),
                      })
                    }
                  >
                    {Array.from(
                      { length: song.totalMeasures },
                      (_, i) => i + 1,
                    ).map((m) => (
                      <option key={m} value={m}>
                        Comp. {m}
                      </option>
                    ))}
                  </select>
                </label>

                <span className="section-stats-pill">
                  Melhor: {secState.bestStreak}/{secState.sectionNotes.length} ·
                  Tent. #{secState.attempts}
                </span>
              </div>
            </section>
          )}

          {/* Interactive Sheet Music with Focus Opacity Hierarchy */}
          <SheetMusicView
            song={song}
            track={track}
            notation={notation}
            activeNoteIndex={sheetActiveNoteIndex}
            noteStatuses={sheetNoteStatuses}
            sectionRange={mode === 'section' ? sectionRange : null}
            liveMidiFloat={liveMidiFloat}
            liveDirection={activeDirection}
            holdProgress={sheetHoldProgress}
            octaveShift={octaveShift}
            showNoteLabels={showNoteLabels}
            onNoteClick={handleNoteClick}
            onMeasureClick={mode === 'section' ? handleMeasureClick : undefined}
          />

          {/* Live Coaching & Target Deviation Card */}
          <section
            className={`coach-card state-${coachTone}`}
            data-direction={activeDirection}
          >
            <div className="coach-top-row">
              <div className="focus-target-info">
                <span className="focus-caption">
                  {mode === 'section'
                    ? `Sequência ${secState.currentStreak}/${secState.sectionNotes.length} · Comp. ${sectionRange.startMeasure}–${sectionRange.endMeasure}`
                    : `Nota ${Math.min(nbnState.currentIndex + 1, track.notes.length)} de ${track.notes.length} · Compasso ${activeScoreNote?.measure ?? 1} · ${nbnProgressPct}%`}
                </span>
                <strong className="focus-note-name">
                  {currentNoteLabel || '—'}
                  {activeScoreNote?.lyric ? ` · "${activeScoreNote.lyric}"` : ''}
                </strong>
              </div>

              <div className="focus-controls">
                {mode === 'note-by-note' && (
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
                )}

                {activeScoreNote && (
                  <button
                    type="button"
                    className="btn-secondary compact"
                    onClick={() =>
                      playReferenceNote(activeScoreNote.midi + octaveShift * 12)
                    }
                  >
                    ♪ Ouvir
                  </button>
                )}

                {mode === 'note-by-note' && (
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
                )}
              </div>
            </div>

            {/* Sequential streak progress bar in Mode 2 */}
            {mode === 'section' && secState.sectionNotes.length > 0 && (
              <div className="streak-bar-track" aria-hidden="true">
                <div
                  className={`streak-bar-fill ${secState.passed ? 'passed' : ''}`}
                  style={{
                    width: `${Math.round((secState.currentStreak / secState.sectionNotes.length) * 100)}%`,
                  }}
                />
              </div>
            )}

            {/* Guidance Banner */}
            <div className={`guidance-pill state-${coachTone}`}>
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
                    className={`mini-meter-dot dir-${activeDirection}`}
                    style={{ left: `${pointerPercent}%` }}
                  />
                )}
              </div>
              <span className="mini-meter-side">♯</span>
            </div>

            {/* Calibration & Reset Strip */}
            <div className="coach-footer-row">
              <div
                className="tolerance-group"
                role="group"
                aria-label="Precisão exigida"
              >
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
                onClick={
                  mode === 'section' ? handleRestartSection : handleRestartNbn
                }
              >
                ↺ Reiniciar
              </button>
            </div>
          </section>

          {/* Stage 1 Completion Card */}
          {mode === 'note-by-note' && nbnState.completed && (
            <section className="completion-card">
              <div className="completion-copy">
                <strong>Etapa 1 concluída!</strong>
                <span>
                  {track.notes.length} notas afinadas ·{' '}
                  <strong>{nbnFirstTryPct}%</strong> de primeira (
                  {nbnState.totalErrors}{' '}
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

          {/* Stage 2 Section Mastered Card */}
          {mode === 'section' && secState.passed && secState.sectionNotes.length > 0 && (
            <section className="completion-card">
              <div className="completion-copy">
                <strong>
                  Trecho Comp. {sectionRange.startMeasure}–
                  {sectionRange.endMeasure} dominado!
                </strong>
                <span>
                  Todas as {secState.sectionNotes.length} notas acertadas em
                  sequência limpa ({secState.attempts}{' '}
                  {secState.attempts === 1 ? 'tentativa' : 'tentativas'}).
                </span>
              </div>
              <div className="completion-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleRestartSection}
                >
                  Repetir
                </button>
                {nextSuggestedSection ? (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => applySectionRange(nextSuggestedSection.range)}
                  >
                    Próximo ({nextSuggestedSection.label}) →
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => setMode('rhythm')}
                  >
                    Etapa 3: Ritmo →
                  </button>
                )}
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
              {isPlayingPreview
                ? '■ Parar áudio'
                : mode === 'section'
                  ? '▶ Ouvir trecho'
                  : '▶ Ouvir melodia'}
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
          <h2>Etapa 3 — Validação de Tempo e Ritmo</h2>
          <p>
            Metrônomo, contagem de entrada, andamento ajustável e validação
            completa de altura + entrada + duração entrando na próxima entrega.
          </p>
        </section>
      )}
    </div>
  );
}
