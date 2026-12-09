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
import {
  beatsPerMeasure,
  formatKeySignatureName,
  formatNoteSpelling,
  getActiveTrack,
} from '../music/musicTheory';
import {
  DEFAULT_TRANSPOSITION,
  formatSemitoneShift,
  formatTranspositionBadge,
  normalizeTransposition,
  transposeSongKey,
} from '../music/transpose';
import type {
  ScoreNote,
  Song,
  SongProgress,
  SongTransposition,
} from '../music/types';
import {
  createNoteByNoteState,
  getLiveDirection,
  jumpNoteByNote,
  stepNoteByNote,
  type NoteByNoteConfig,
  type NoteByNoteState,
} from '../practice/noteByNoteEngine';
import {
  evaluatePitchAgainstTarget,
  formatPitchGuidance,
  resolveToleranceCents,
  type TolerancePreset,
} from '../practice/pitchMatch';
import {
  createIdleRhythmState,
  startRhythmRun,
  stepRhythmRun,
  type RhythmConfig,
  type RhythmState,
} from '../practice/rhythmEngine';
import {
  buildSuggestedSections,
  createSectionPracticeState,
  extractSectionNotes,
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
  onStartMic: () => Promise<void>;
  onToggleMic: () => void;
  onSelectSong: (songId: string) => void;
  onRegisterFrameListener: (fn: ((frame: AudioFrame) => void) | null) => void;
  onUpdateProgress: (songId: string, patch: Partial<SongProgress>) => void;
  onUpdateTranspose: (songId: string, transpose: SongTransposition) => void;
  onGoToRepertoire: () => void;
}

const SPEED_PRESETS = [60, 75, 85, 100];
const OCTAVE_OPTIONS: ReadonlyArray<{ value: number; label: string; hint?: string }> = [
  { value: -2, label: '−2 8ª' },
  { value: -1, label: '−1 8ª', hint: 'Grave' },
  { value: 0, label: 'Original' },
  { value: 1, label: '+1 8ª', hint: 'Aguda' },
  { value: 2, label: '+2 8ª' },
];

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
  onStartMic,
  onToggleMic,
  onSelectSong,
  onRegisterFrameListener,
  onUpdateProgress,
  onUpdateTranspose,
  onGoToRepertoire,
}: PracticeSectionProps) {
  const rawTrack = getActiveTrack(song);
  const profileConfig = INPUT_PROFILES[inputProfile];

  const transpose = song.transpose ?? DEFAULT_TRANSPOSITION;
  const { octaveShift, semitoneShift } = transpose;

  // Apply fine key shift (semitones/tons) to the score, key signature & pitch spelling
  const { song: displaySong, track } = useMemo(
    () => transposeSongKey(song, rawTrack, semitoneShift),
    [song, rawTrack, semitoneShift],
  );

  const [mode, setMode] = useState<PracticeMode>('note-by-note');
  const [anyOctave, setAnyOctave] = useState(false);
  const [transposeOpen, setTransposeOpen] = useState(true);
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

  // Stage 3 (Rhythm & Tempo) state
  const [rhythmScope, setRhythmScope] = useState<'full' | 'section'>('full');
  const [speedPercent, setSpeedPercent] = useState(100);
  const [metronomeEnabled, setMetronomeEnabled] = useState(true);

  const rhythmNotes = useMemo(
    () =>
      rhythmScope === 'section'
        ? extractSectionNotes(track.notes, sectionRange)
        : track.notes,
    [rhythmScope, track.notes, sectionRange],
  );

  const [rhythmState, setRhythmState] = useState<RhythmState>(() =>
    createIdleRhythmState(track.notes, song.timeSignature),
  );
  const rhythmStateRef = useRef<RhythmState>(rhythmState);
  rhythmStateRef.current = rhythmState;

  const rhythmRafRef = useRef<number | null>(null);
  const lastClickBeatRef = useRef<number>(-9999);
  const metronomeRef = useRef(metronomeEnabled);
  metronomeRef.current = metronomeEnabled;

  // Prevent speaker reference tones from triggering microphone hits
  const muteEvalUntilRef = useRef<number>(0);

  const toleranceCents = resolveToleranceCents(tolerancePreset, inputProfile);
  const effectiveBpm = Math.max(
    35,
    Math.min(220, Math.round((song.bpm * speedPercent) / 100)),
  );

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

  const rhythmConfig = useMemo<RhythmConfig>(
    () => ({
      bpm: effectiveBpm,
      timeSignature: song.timeSignature,
      toleranceCents,
      octaveShift,
      anyOctave,
    }),
    [effectiveBpm, song.timeSignature, toleranceCents, octaveShift, anyOctave],
  );
  const rhythmConfigRef = useRef(rhythmConfig);
  rhythmConfigRef.current = rhythmConfig;

  const isPreviewRef = useRef(isPlayingPreview);
  isPreviewRef.current = isPlayingPreview;

  const stopRhythmLoop = useCallback(() => {
    if (rhythmRafRef.current !== null) {
      cancelAnimationFrame(rhythmRafRef.current);
      rhythmRafRef.current = null;
    }
  }, []);

  const resetRhythmIdle = useCallback(
    (notesForRhythm: ScoreNote[]) => {
      stopRhythmLoop();
      const idle = createIdleRhythmState(notesForRhythm, song.timeSignature);
      rhythmStateRef.current = idle;
      setRhythmState(idle);
      lastClickBeatRef.current = -9999;
    },
    [song.timeSignature, stopRhythmLoop],
  );

  // Full reset ONLY when switching song or track
  const lastSongTrackRef = useRef(`${song.id}::${rawTrack.id}`);
  useEffect(() => {
    const key = `${song.id}::${rawTrack.id}`;
    if (lastSongTrackRef.current === key) return;
    lastSongTrackRef.current = key;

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

    resetRhythmIdle(track.notes);
  }, [song.id, song.totalMeasures, rawTrack.id, track.notes, resetRhythmIdle]);

  // Smoothly swap transposed note targets in place when adjusting key/semitones
  useEffect(() => {
    setNbnState((prev) => {
      const next: NoteByNoteState = {
        ...prev,
        notes: track.notes,
        currentIndex: Math.min(prev.currentIndex, Math.max(0, track.notes.length - 1)),
        holdAccumMs: 0,
        holdDropoutMs: 0,
        wrongAccumMs: 0,
        holdProgress: 0,
      };
      nbnStateRef.current = next;
      return next;
    });

    setSecState((prev) => {
      const nextSectionNotes = extractSectionNotes(track.notes, prev.range);
      const next: SectionPracticeState = {
        ...prev,
        sectionNotes: nextSectionNotes,
        position: Math.min(prev.position, Math.max(0, nextSectionNotes.length - 1)),
        holdAccumMs: 0,
        holdDropoutMs: 0,
        wrongAccumMs: 0,
        holdProgress: 0,
      };
      secStateRef.current = next;
      return next;
    });
  }, [track.notes]);

  // Reset rhythm state if scope or transposed notes change while idle/finished
  useEffect(() => {
    if (
      rhythmStateRef.current.phase === 'idle' ||
      rhythmStateRef.current.phase === 'finished'
    ) {
      resetRhythmIdle(rhythmNotes);
    }
  }, [rhythmNotes, resetRhythmIdle]);

  useEffect(() => {
    return () => {
      stopRhythmLoop();
      sharedSynth.stopAll();
      onRegisterFrameListener(null);
    };
  }, [onRegisterFrameListener, stopRhythmLoop]);

  const applyTranspose = useCallback(
    (nextOctave: number, nextSemitone: number) => {
      const normalized = normalizeTransposition(nextOctave, nextSemitone);
      onUpdateTranspose(song.id, normalized);
    },
    [onUpdateTranspose, song.id],
  );

  const applySectionRange = useCallback(
    (nextRange: MeasureRange) => {
      sharedSynth.stopAll();
      setIsPlayingPreview(false);
      const clamped: MeasureRange = {
        startMeasure: Math.max(
          1,
          Math.min(
            song.totalMeasures,
            Math.min(nextRange.startMeasure, nextRange.endMeasure),
          ),
        ),
        endMeasure: Math.max(
          1,
          Math.min(
            song.totalMeasures,
            Math.max(nextRange.startMeasure, nextRange.endMeasure),
          ),
        ),
      };
      setSectionRange(clamped);
      const fresh = createSectionPracticeState(track.notes, clamped);
      secStateRef.current = fresh;
      setSecState(fresh);
    },
    [song.totalMeasures, track.notes],
  );

  const finalizeRhythmProgress = useCallback(
    (state: RhythmState) => {
      if (state.summary) {
        onUpdateProgress(song.id, {
          bestRhythmScore: state.summary.overallScore,
        });
      }
    },
    [onUpdateProgress, song.id],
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

    if (mode === 'rhythm') {
      onRegisterFrameListener((frame) => {
        const cur = rhythmStateRef.current;
        if (cur.phase !== 'count-in' && cur.phase !== 'running') return;

        const res = stepRhythmRun(
          cur,
          frame.timestampMs,
          rhythmConfigRef.current,
          {
            timestampMs: frame.timestampMs,
            midiFloat: frame.midiFloat,
            signalState: frame.signalState,
            onsetDetected: frame.onsetDetected,
          },
        );
        rhythmStateRef.current = res.state;
        setRhythmState(res.state);

        if (res.justFinished) {
          stopRhythmLoop();
          finalizeRhythmProgress(res.state);
        }
      });
      return () => onRegisterFrameListener(null);
    }

    onRegisterFrameListener(null);
    return undefined;
  }, [
    mode,
    onRegisterFrameListener,
    onUpdateProgress,
    song.id,
    stopRhythmLoop,
    finalizeRhythmProgress,
  ]);

  const handleStartRhythm = async () => {
    if (rhythmNotes.length === 0) return;
    sharedSynth.stopAll();
    setIsPlayingPreview(false);

    if (micStatus !== 'listening') {
      await onStartMic();
    }

    const now = performance.now();
    const started = startRhythmRun(
      rhythmNotes,
      song.timeSignature,
      effectiveBpm,
      now,
    );
    rhythmStateRef.current = started;
    setRhythmState(started);

    const measureBeats = Math.max(
      1,
      Math.round(beatsPerMeasure(song.timeSignature)),
    );
    lastClickBeatRef.current = Math.floor(started.currentBeat);
    if (metronomeRef.current) {
      sharedSynth.playMetronomeClick(true);
    }

    stopRhythmLoop();
    const tick = () => {
      const cur = rhythmStateRef.current;
      if (cur.phase !== 'count-in' && cur.phase !== 'running') {
        rhythmRafRef.current = null;
        return;
      }

      const t = performance.now();
      const res = stepRhythmRun(cur, t, rhythmConfigRef.current);
      rhythmStateRef.current = res.state;
      setRhythmState(res.state);

      const wholeBeat = Math.floor(res.state.currentBeat);
      if (
        wholeBeat > lastClickBeatRef.current &&
        res.state.phase !== 'finished'
      ) {
        lastClickBeatRef.current = wholeBeat;
        if (metronomeRef.current) {
          const beatInBar =
            ((wholeBeat % measureBeats) + measureBeats) % measureBeats;
          sharedSynth.playMetronomeClick(beatInBar === 0);
        }
      }

      if (res.justFinished) {
        rhythmRafRef.current = null;
        finalizeRhythmProgress(res.state);
        return;
      }

      rhythmRafRef.current = requestAnimationFrame(tick);
    };

    rhythmRafRef.current = requestAnimationFrame(tick);
  };

  const handleStopRhythm = () => {
    resetRhythmIdle(rhythmNotes);
  };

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

  const handleSwitchMode = (nextMode: PracticeMode) => {
    sharedSynth.stopAll();
    setIsPlayingPreview(false);
    stopRhythmLoop();
    if (nextMode !== 'rhythm' && rhythmStateRef.current.phase !== 'idle') {
      resetRhythmIdle(rhythmNotes);
    }
    setMode(nextMode);
  };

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
      mode === 'section'
        ? secState.sectionNotes
        : mode === 'rhythm'
          ? rhythmNotes
          : track.notes;
    if (sourceNotes.length === 0) return;

    const previewBpm = mode === 'rhythm' ? effectiveBpm : song.bpm;
    const secPerBeat = 60 / Math.max(30, previewBpm);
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
        } else if (mode === 'note-by-note') {
          setNbnState((prev) => ({ ...prev, currentIndex: idx }));
        } else {
          setRhythmState((prev) => ({ ...prev, activeNoteIndex: idx }));
        }
      },
      onComplete: () => {
        setIsPlayingPreview(false);
        muteEvalUntilRef.current = performance.now() + 260;
      },
    });
  };

  const isSectionMode = mode === 'section';
  const isRhythmMode = mode === 'rhythm';
  const isRhythmActive =
    rhythmState.phase === 'count-in' || rhythmState.phase === 'running';

  const activeScoreNote: ScoreNote | undefined = isSectionMode
    ? secState.sectionNotes[secState.position]
    : isRhythmMode
      ? track.notes[rhythmState.activeNoteIndex]
      : track.notes[nbnState.currentIndex];

  const sheetActiveNoteIndex = activeScoreNote ? activeScoreNote.index : -1;
  const sheetNoteStatuses = isSectionMode
    ? secState.noteStatuses
    : isRhythmMode
      ? rhythmState.noteStatuses
      : nbnState.noteStatuses;
  const sheetNoteBadges = isRhythmMode ? rhythmState.noteBadges : undefined;
  const sheetHoldProgress = isSectionMode
    ? secState.holdProgress
    : isRhythmMode
      ? 0
      : nbnState.holdProgress;

  const rhythmLiveMatch =
    isRhythmMode && liveMidiFloat !== null && activeScoreNote
      ? evaluatePitchAgainstTarget(liveMidiFloat, activeScoreNote.midi, {
          toleranceCents,
          octaveShift,
          anyOctave,
        })
      : null;

  const activeMatch = isSectionMode
    ? secState.lastMatch
    : isRhythmMode
      ? rhythmLiveMatch
      : nbnState.lastMatch;

  const activeDirection = isSectionMode
    ? activeMatch?.direction ?? 'idle'
    : isRhythmMode
      ? rhythmLiveMatch?.direction ?? 'idle'
      : getLiveDirection(nbnState);

  const currentNoteLabel = activeScoreNote
    ? formatNoteSpelling(
        activeScoreNote.step,
        activeScoreNote.alter,
        activeScoreNote.octave + octaveShift,
        notation,
      )
    : '';

  const effectiveMinNote = formatMidiNote(
    track.minMidi + octaveShift * 12,
    notation,
  ).full;
  const effectiveMaxNote = formatMidiNote(
    track.maxMidi + octaveShift * 12,
    notation,
  ).full;
  const effectiveKeyName = formatKeySignatureName(
    displaySong.keySignatureFifths,
    notation,
  );
  const transposeSummaryBadge = formatTranspositionBadge(transpose);
  const isTransposed = octaveShift !== 0 || semitoneShift !== 0;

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
      guidanceText =
        'Este intervalo de compassos não possui notas — escolha outro trecho.';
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
    if (isRhythmActive) return;
    playReferenceNote(note.midi + octaveShift * 12);
    if (mode === 'note-by-note') {
      const jumped = jumpNoteByNote(nbnStateRef.current, note.index);
      nbnStateRef.current = jumped;
      setNbnState(jumped);
    }
  };

  const handleMeasureClick = (measureNum: number) => {
    if (mode !== 'section') return;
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

  const handlePracticeWeakMeasure = (measureNum: number) => {
    const start = Math.max(1, measureNum);
    const end = Math.min(song.totalMeasures, measureNum + 1);
    applySectionRange({ startMeasure: start, endMeasure: end });
    handleSwitchMode('section');
  };

  return (
    <div className="practice-view">
      {/* Song Selector & Quick Display Options */}
      <div className="practice-header">
        <div className="practice-song-picker">
          <select
            aria-label="Selecionar música para treino"
            value={song.id}
            disabled={isRhythmActive}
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
            className={`chip-btn ${isTransposed ? 'active-alt' : ''}`}
            aria-expanded={transposeOpen}
            onClick={() => setTransposeOpen((v) => !v)}
            title="Ajustar oitava (voz masculina/feminina) e tom da música"
          >
            {transposeSummaryBadge ? `Tom: ${transposeSummaryBadge}` : 'Oitava & Tom'}
            <span aria-hidden="true">{transposeOpen ? '▴' : '▾'}</span>
          </button>
        </div>
      </div>

      {/* Octave (Male/Female Voice) & Key/Tone Transposition Panel */}
      {transposeOpen && (
        <section
          className="transpose-card"
          aria-label="Ajuste de oitava e tom da música"
        >
          <div className="transpose-row">
            <span className="transpose-label">Oitava</span>
            <div className="octave-pills" role="group" aria-label="Ajuste de oitava">
              {OCTAVE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  disabled={isRhythmActive || anyOctave}
                  className={`transpose-pill ${!anyOctave && octaveShift === opt.value ? 'active' : ''}`}
                  onClick={() => applyTranspose(opt.value, semitoneShift)}
                >
                  <span>{opt.label}</span>
                  {opt.hint && <small>{opt.hint}</small>}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={isRhythmActive}
              className={`chip-btn ${anyOctave ? 'active-alt' : ''}`}
              onClick={() => setAnyOctave((v) => !v)}
              title="Aceitar a nota correta em qualquer oitava"
            >
              8ª Livre
            </button>
          </div>

          <div className="transpose-row">
            <span className="transpose-label">Tom</span>
            <div className="tone-stepper" role="group" aria-label="Ajuste de tom e semitom">
              <button
                type="button"
                className="tone-step-btn"
                disabled={isRhythmActive}
                onClick={() => applyTranspose(octaveShift, semitoneShift - 2)}
                title="Descer 1 tom (2 semitons)"
              >
                −1 tom
              </button>
              <button
                type="button"
                className="tone-step-btn half"
                disabled={isRhythmActive}
                onClick={() => applyTranspose(octaveShift, semitoneShift - 1)}
                title="Descer meio tom (1 semitom)"
              >
                −½
              </button>

              <span className={`tone-readout ${semitoneShift !== 0 ? 'shifted' : ''}`}>
                <strong>{formatSemitoneShift(semitoneShift)}</strong>
                <small>{effectiveKeyName}</small>
              </span>

              <button
                type="button"
                className="tone-step-btn half"
                disabled={isRhythmActive}
                onClick={() => applyTranspose(octaveShift, semitoneShift + 1)}
                title="Subir meio tom (1 semitom)"
              >
                +½
              </button>
              <button
                type="button"
                className="tone-step-btn"
                disabled={isRhythmActive}
                onClick={() => applyTranspose(octaveShift, semitoneShift + 2)}
                title="Subir 1 tom (2 semitons)"
              >
                +1 tom
              </button>
            </div>
          </div>

          <div className="transpose-footer">
            <span className="range-pill">
              Extensão:{' '}
              <strong>
                {effectiveMinNote} – {effectiveMaxNote}
              </strong>
            </span>

            <div className="transpose-footer-actions">
              {track.notes[0] && (
                <button
                  type="button"
                  className="chip-btn"
                  disabled={isRhythmActive}
                  onClick={() =>
                    playReferenceNote(track.notes[0].midi + octaveShift * 12)
                  }
                  title="Ouvir a primeira nota no tom ajustado"
                >
                  ♪ Testar tom
                </button>
              )}
              {isTransposed && (
                <button
                  type="button"
                  className="chip-btn"
                  disabled={isRhythmActive}
                  onClick={() => applyTranspose(0, 0)}
                >
                  ↺ Original
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* 3-Stage Progressive Mode Switcher */}
      <div className="mode-tabs" role="tablist" aria-label="Etapas de treino">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'note-by-note'}
          className={`mode-tab ${mode === 'note-by-note' ? 'active' : ''}`}
          onClick={() => handleSwitchMode('note-by-note')}
        >
          <span className="mode-step-num">1</span>
          <span>Nota a Nota</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mode === 'section'}
          className={`mode-tab ${mode === 'section' ? 'active' : ''}`}
          onClick={() => handleSwitchMode('section')}
        >
          <span className="mode-step-num">2</span>
          <span>Por Trechos</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mode === 'rhythm'}
          className={`mode-tab ${mode === 'rhythm' ? 'active' : ''}`}
          onClick={() => handleSwitchMode('rhythm')}
        >
          <span className="mode-step-num">3</span>
          <span>Tempo &amp; Ritmo</span>
        </button>
      </div>

      {/* Stage 2 Section Picker */}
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
                {Array.from({ length: song.totalMeasures }, (_, i) => i + 1).map(
                  (m) => (
                    <option key={m} value={m}>
                      Comp. {m}
                    </option>
                  ),
                )}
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
                {Array.from({ length: song.totalMeasures }, (_, i) => i + 1).map(
                  (m) => (
                    <option key={m} value={m}>
                      Comp. {m}
                    </option>
                  ),
                )}
              </select>
            </label>

            <span className="section-stats-pill">
              Melhor: {secState.bestStreak}/{secState.sectionNotes.length} ·
              Tent. #{secState.attempts}
            </span>
          </div>
        </section>
      )}

      {/* Stage 3 Rhythm & Tempo Controls */}
      {mode === 'rhythm' && (
        <section className="rhythm-controls-card">
          <div className="rhythm-controls-row">
            <div
              className="rhythm-scope-group"
              role="group"
              aria-label="Escopo do treino rítmico"
            >
              <button
                type="button"
                className={`tol-btn ${rhythmScope === 'full' ? 'active' : ''}`}
                disabled={isRhythmActive}
                onClick={() => setRhythmScope('full')}
              >
                Música inteira
              </button>
              <button
                type="button"
                className={`tol-btn ${rhythmScope === 'section' ? 'active' : ''}`}
                disabled={isRhythmActive}
                onClick={() => setRhythmScope('section')}
              >
                Trecho (Comp. {sectionRange.startMeasure}–
                {sectionRange.endMeasure})
              </button>
            </div>

            <button
              type="button"
              className={`chip-btn ${metronomeEnabled ? 'active' : ''}`}
              onClick={() => setMetronomeEnabled((v) => !v)}
            >
              {metronomeEnabled ? 'Metrônomo ON' : 'Metrônomo OFF'}
            </button>
          </div>

          <div className="rhythm-tempo-row">
            <span className="tempo-badge">
              <strong>{effectiveBpm}</strong> BPM ({speedPercent}%)
            </span>

            <div className="speed-presets">
              {SPEED_PRESETS.map((pct) => (
                <button
                  key={pct}
                  type="button"
                  disabled={isRhythmActive}
                  className={`tol-btn ${speedPercent === pct ? 'active' : ''}`}
                  onClick={() => setSpeedPercent(pct)}
                >
                  {pct}%
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Interactive Sheet Music with Focus Opacity Hierarchy */}
      <div className="sheet-wrapper">
        <SheetMusicView
          song={displaySong}
          track={track}
          notation={notation}
          activeNoteIndex={sheetActiveNoteIndex}
          noteStatuses={sheetNoteStatuses}
          noteBadges={sheetNoteBadges}
          sectionRange={
            mode === 'section' ||
            (mode === 'rhythm' && rhythmScope === 'section')
              ? sectionRange
              : null
          }
          liveMidiFloat={liveMidiFloat}
          liveDirection={activeDirection}
          holdProgress={sheetHoldProgress}
          playheadBeat={
            mode === 'rhythm' && rhythmState.phase === 'running'
              ? rhythmState.currentBeat
              : null
          }
          octaveShift={octaveShift}
          showNoteLabels={showNoteLabels}
          onNoteClick={handleNoteClick}
          onMeasureClick={mode === 'section' ? handleMeasureClick : undefined}
        />

        {/* Visual Count-In Overlay for Stage 3 */}
        {mode === 'rhythm' &&
          rhythmState.phase === 'count-in' &&
          rhythmState.countInDisplayBeat !== null && (
            <div className="countin-overlay" aria-live="assertive">
              <span className="countin-caption">Prepare-se...</span>
              <strong className="countin-number">
                {rhythmState.countInDisplayBeat}
              </strong>
            </div>
          )}
      </div>

      {/* Stage 1 & Stage 2 Live Coaching Card */}
      {(mode === 'note-by-note' || mode === 'section') && (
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

          <div className={`guidance-pill state-${coachTone}`}>{guidanceText}</div>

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
      )}

      {/* Stage 3 Live Rhythm HUD */}
      {mode === 'rhythm' && rhythmState.phase !== 'finished' && (
        <section className="coach-card">
          <div className="coach-top-row">
            <div className="focus-target-info">
              <span className="focus-caption">
                {rhythmState.phase === 'running'
                  ? `Avaliando ao vivo · Compasso ${activeScoreNote?.measure ?? 1}`
                  : rhythmState.phase === 'count-in'
                    ? 'Contagem de entrada'
                    : `Pronto · ${rhythmNotes.length} notas a ${effectiveBpm} BPM`}
              </span>
              <strong className="focus-note-name">
                {currentNoteLabel || '—'}
                {activeScoreNote?.lyric ? ` · "${activeScoreNote.lyric}"` : ''}
              </strong>
            </div>

            <div className="tolerance-group">
              {(['relaxed', 'balanced', 'strict'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={isRhythmActive}
                  className={`tol-btn ${tolerancePreset === preset ? 'active' : ''}`}
                  onClick={() => setTolerancePreset(preset)}
                >
                  {preset === 'relaxed'
                    ? '±35¢'
                    : preset === 'strict'
                      ? '±12¢'
                      : `±${profileConfig.defaultToleranceCents}¢`}
                </button>
              ))}
            </div>
          </div>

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
        </section>
      )}

      {/* Stage 3 Detailed Post-Run Report Card */}
      {mode === 'rhythm' &&
        rhythmState.phase === 'finished' &&
        rhythmState.summary && (
          <section className="rhythm-report-card">
            <div className="rhythm-report-header">
              <div>
                <h3>Resultado da Execução</h3>
                <p>
                  {rhythmState.summary.perfectCount} perfeitas ·{' '}
                  {rhythmState.summary.partialCount} quase ·{' '}
                  {rhythmState.summary.missCount}{' '}
                  {rhythmState.summary.missCount === 1 ? 'erro' : 'erros'} (
                  {effectiveBpm} BPM)
                </p>
              </div>
              <div
                className={`score-badge ${
                  rhythmState.summary.overallScore >= 85
                    ? 'great'
                    : rhythmState.summary.overallScore >= 60
                      ? 'good'
                      : 'needs-work'
                }`}
              >
                {rhythmState.summary.overallScore}%
              </div>
            </div>

            <div className="rhythm-metrics-grid">
              <div className="metric-bar-item">
                <div className="metric-bar-head">
                  <span>Afinação</span>
                  <strong>{rhythmState.summary.pitchScore}%</strong>
                </div>
                <div className="metric-track">
                  <div
                    className="metric-fill pitch"
                    style={{ width: `${rhythmState.summary.pitchScore}%` }}
                  />
                </div>
              </div>

              <div className="metric-bar-item">
                <div className="metric-bar-head">
                  <span>Entrada / Ritmo</span>
                  <strong>{rhythmState.summary.timingScore}%</strong>
                </div>
                <div className="metric-track">
                  <div
                    className="metric-fill timing"
                    style={{ width: `${rhythmState.summary.timingScore}%` }}
                  />
                </div>
              </div>

              <div className="metric-bar-item">
                <div className="metric-bar-head">
                  <span>Duração</span>
                  <strong>{rhythmState.summary.durationScore}%</strong>
                </div>
                <div className="metric-track">
                  <div
                    className="metric-fill duration"
                    style={{ width: `${rhythmState.summary.durationScore}%` }}
                  />
                </div>
              </div>
            </div>

            {rhythmState.summary.weakMeasures.length > 0 && (
              <div className="weak-measures-row">
                <span>Pontos para reforçar:</span>
                <div className="weak-measures-chips">
                  {rhythmState.summary.weakMeasures.slice(0, 5).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className="section-chip"
                      onClick={() => handlePracticeWeakMeasure(m)}
                    >
                      Treinar Comp. {m} →
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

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
              onClick={() => handleSwitchMode('section')}
            >
              Etapa 2: Trechos →
            </button>
          </div>
        </section>
      )}

      {/* Stage 2 Section Mastered Card */}
      {mode === 'section' &&
        secState.passed &&
        secState.sectionNotes.length > 0 && (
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
                  onClick={() => handleSwitchMode('rhythm')}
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

      {/* Primary Action Row */}
      <div className="practice-action-row">
        <button
          type="button"
          className={`btn-secondary ${isPlayingPreview ? 'playing' : ''}`}
          disabled={isRhythmActive}
          onClick={handleTogglePreview}
        >
          {isPlayingPreview
            ? '■ Parar áudio'
            : mode === 'section'
              ? '▶ Ouvir trecho'
              : '▶ Ouvir melodia'}
        </button>

        {mode === 'rhythm' ? (
          isRhythmActive ? (
            <button
              type="button"
              className="btn-primary mic-active"
              onClick={handleStopRhythm}
            >
              ■ Parar Validação
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary"
              disabled={rhythmNotes.length === 0}
              onClick={() => void handleStartRhythm()}
            >
              {rhythmState.phase === 'finished'
                ? '↺ Tentar Novamente'
                : '▶ Iniciar Validação de Ritmo'}
            </button>
          )
        ) : (
          <button
            type="button"
            className={`btn-primary ${isListening ? 'mic-active' : ''}`}
            onClick={onToggleMic}
          >
            {isListening ? 'Pausar Microfone' : 'Ativar Microfone'}
          </button>
        )}
      </div>
    </div>
  );
}
