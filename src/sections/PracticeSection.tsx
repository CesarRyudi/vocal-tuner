import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  computeCalibratedPracticeParams,
  MAX_MARGIN_PERCENT,
  MIN_MARGIN_PERCENT,
  type InputProfile,
} from '../audio/inputProfiles';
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
  deleteNote,
  insertNoteAfter,
  MAX_EDIT_BPM,
  MIN_EDIT_BPM,
  setNoteDuration,
  setNoteLyric,
  shiftNotePitch,
  updateSongMetadata,
} from '../music/scoreEditor';
import {
  DEFAULT_TRANSPOSITION,
  formatSemitoneShift,
  normalizeTransposition,
  transposeSongKey,
} from '../music/transpose';
import type {
  NoteDurationType,
  ScoreNote,
  Song,
  SongProgress,
  SongTransposition,
} from '../music/types';
import {
  createNoteByNoteState,
  getLiveDirection,
  jumpNoteByGlobalIndex,
  jumpNoteByNote,
  stepNoteByNote,
  type NoteByNoteConfig,
  type NoteByNoteState,
} from '../practice/noteByNoteEngine';
import {
  describeMarginLevel,
  evaluatePitchAgainstTarget,
  formatPitchGuidance,
} from '../practice/pitchMatch';
import {
  createIdleRhythmState,
  startRhythmRun,
  stepRhythmRun,
  type RhythmConfig,
  type RhythmState,
} from '../practice/rhythmEngine';
import {
  buildNoteWindowOptions,
  buildSuggestedSections,
  createSectionPracticeState,
  createSectionPracticeStateFromNotes,
  extractNoteWindow,
  extractSectionNotes,
  findFirstNonEmptyRange,
  formatNoteWindowLabel,
  formatPassageLabel,
  getNextNoteWindow,
  getNextPassageRange,
  getPrevNoteWindow,
  getPrevPassageRange,
  normalizeNoteWindow,
  stepSectionPractice,
  type ChunkSizeOption,
  type NoteWindow,
  type SectionConfig,
  type SectionPracticeState,
} from '../practice/sectionEngine';

export type PracticeMode = 'note-by-note' | 'section' | 'rhythm' | 'listen-repeat';

interface PracticeSectionProps {
  song: Song;
  notation: NotationMode;
  a4Hz: number;
  inputProfile: InputProfile;
  errorMarginPercent: number;
  defaultOctaveShift: number;
  anyOctave: boolean;
  onChangeAnyOctave: (anyOctave: boolean) => void;
  onChangeErrorMargin: (marginPercent: number) => void;
  micStatus: TunerStatus;
  micError: TunerError | null;
  signalState: SignalState;
  pitchInfo: PitchInfo | null;
  onStartMic: () => Promise<void>;
  onToggleMic: () => void;
  onRegisterFrameListener: (fn: ((frame: AudioFrame) => void) | null) => void;
  onUpdateProgress: (songId: string, patch: Partial<SongProgress>) => void;
  onUpdateTranspose: (songId: string, transpose: SongTransposition) => void;
  onUpdateSong: (updatedSong: Song) => void;
  onGoToRepertoire: () => void;
}

const SPEED_PRESETS = [60, 75, 85, 100];
const NOTE_COUNT_PRESETS = [2, 3, 4, 6, 8];
const MARGIN_PRESET_CARDS = [
  { value: 25, label: 'Rigoroso', pct: '±25%', desc: 'Afinação bem precisa' },
  { value: 50, label: 'Padrão', pct: '±50%', desc: 'Equilibrado para estudo' },
  { value: 70, label: 'Confortável', pct: '±70%', desc: 'Natural para voz' },
  { value: 95, label: 'Livre', pct: '±95%', desc: 'Foco em leitura e fluidez' },
];
const OCTAVE_OPTIONS: ReadonlyArray<{
  value: number;
  label: string;
  hint?: string;
}> = [
  { value: -2, label: '−2 8ª' },
  { value: -1, label: '−1 8ª', hint: 'Grave' },
  { value: 0, label: 'Original' },
  { value: 1, label: '+1 8ª', hint: 'Aguda' },
  { value: 2, label: '+2 8ª' },
];
const DURATION_OPTIONS: ReadonlyArray<{
  type: NoteDurationType;
  symbol: string;
  short: string;
  title: string;
}> = [
  { type: 'whole', symbol: '𝅝', short: '4t', title: 'Semibreve (4 tempos)' },
  { type: 'half', symbol: '𝅗𝅥', short: '2t', title: 'Mínima (2 tempos)' },
  { type: 'quarter', symbol: '♩', short: '1t', title: 'Semínima (1 tempo)' },
  { type: 'eighth', symbol: '♪', short: '½', title: 'Colcheia (½ tempo)' },
  { type: 'sixteenth', symbol: '♬', short: '¼', title: 'Semicolcheia (¼ tempo)' },
];

function defaultChunkSizeForSong(totalMeasures: number): ChunkSizeOption {
  if (totalMeasures <= 2) return 'all';
  return 2;
}

export function PracticeSection({
  song,
  notation,
  a4Hz,
  inputProfile,
  errorMarginPercent,
  defaultOctaveShift,
  anyOctave,
  onChangeAnyOctave,
  onChangeErrorMargin,
  micStatus,
  micError,
  signalState,
  pitchInfo,
  onStartMic,
  onToggleMic,
  onRegisterFrameListener,
  onUpdateProgress,
  onUpdateTranspose,
  onUpdateSong,
  onGoToRepertoire,
}: PracticeSectionProps) {
  const rawTrack = getActiveTrack(song);

  const transpose = song.transpose ?? {
    ...DEFAULT_TRANSPOSITION,
    octaveShift: defaultOctaveShift,
  };
  const { octaveShift, semitoneShift } = transpose;

  // Apply fine key shift (semitones/tons) to the score, key signature & pitch spelling
  const { song: displaySong, track } = useMemo(
    () => transposeSongKey(song, rawTrack, semitoneShift),
    [song, rawTrack, semitoneShift],
  );

  const [mode, setMode] = useState<PracticeMode>('note-by-note');
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'passage' | 'transpose' | 'rigor'>('passage');
  const [showNoteLabels, setShowNoteLabels] = useState(true);
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);

  // Interactive Score Edit Mode state
  const [editMode, setEditMode] = useState(false);
  const [editNoteIndex, setEditNoteIndex] = useState(0);
  const [undoStack, setUndoStack] = useState<Song[]>([]);
  const [songMetaModalOpen, setSongMetaModalOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState(song.title);
  const [draftBpm, setDraftBpm] = useState(song.bpm);
  const editModeRef = useRef(editMode);
  editModeRef.current = editMode;
  const lastEditKindRef = useRef<string | null>(null);

  // Unified Passage State: supports both Measure-based blocks AND N-note interval drills (2, 3, 4... notes)
  const [scopeUnit, setScopeUnit] = useState<'measures' | 'notes'>('measures');
  const [noteWindow, setNoteWindow] = useState<NoteWindow>({ startIndex: 0, count: 3 });
  const [autoLoop, setAutoLoop] = useState(false);
  const autoLoopRef = useRef(autoLoop);
  autoLoopRef.current = autoLoop;
  const [loopBanner, setLoopBanner] = useState<{
    title: string;
    detail: string;
    scorePct?: number;
  } | null>(null);
  const loopTimerRef = useRef<number | null>(null);

  const [chunkSize, setChunkSize] = useState<ChunkSizeOption>(() =>
    defaultChunkSizeForSong(song.totalMeasures),
  );
  const suggestedSections = useMemo(
    () => buildSuggestedSections(song.totalMeasures, chunkSize, track.notes),
    [song.totalMeasures, chunkSize, track.notes],
  );
  const [sectionRange, setSectionRange] = useState<MeasureRange>(() =>
    findFirstNonEmptyRange(
      track.notes,
      song.totalMeasures,
      defaultChunkSizeForSong(song.totalMeasures),
      1,
    ),
  );

  // Listen & Repeat (Call-and-Response) uses note-window slicing natively
  const isNoteScope = mode === 'listen-repeat' || scopeUnit === 'notes';

  const isWholeSongRange =
    !isNoteScope &&
    sectionRange.startMeasure === 1 &&
    sectionRange.endMeasure === song.totalMeasures;

  const activePassageNotes = useMemo(
    () =>
      isNoteScope
        ? extractNoteWindow(track.notes, noteWindow)
        : extractSectionNotes(track.notes, sectionRange),
    [isNoteScope, track.notes, noteWindow, sectionRange],
  );
  const activePassageNotesRef = useRef(activePassageNotes);
  activePassageNotesRef.current = activePassageNotes;

  const activeNoteIndexRange = useMemo(() => {
    if (!isNoteScope || activePassageNotes.length === 0) return null;
    return {
      startIndex: activePassageNotes[0].index,
      endIndex: activePassageNotes[activePassageNotes.length - 1].index,
    };
  }, [isNoteScope, activePassageNotes]);

  const noteWindowOptions = useMemo(
    () => buildNoteWindowOptions(track.notes.length, noteWindow.count),
    [track.notes.length, noteWindow.count],
  );

  // Stage 1 (Note-by-Note on active passage) & Listen-Repeat singing state
  const [nbnState, setNbnState] = useState<NoteByNoteState>(() =>
    createNoteByNoteState(activePassageNotes),
  );
  const [nbnReps, setNbnReps] = useState(1);
  const nbnStateRef = useRef<NoteByNoteState>(nbnState);
  nbnStateRef.current = nbnState;

  // Stage 2 (Section sequential consistency) state
  const [secState, setSecState] = useState<SectionPracticeState>(() =>
    createSectionPracticeState(track.notes, sectionRange),
  );
  const [secReps, setSecReps] = useState(1);
  const secStateRef = useRef<SectionPracticeState>(secState);
  secStateRef.current = secState;

  // Stage 4 (Listen & Repeat / Call-and-Response) state
  const [lrPhase, setLrPhase] = useState<'idle' | 'listening' | 'singing' | 'completed'>('idle');
  const lrPhaseRef = useRef(lrPhase);
  lrPhaseRef.current = lrPhase;
  const [lrPreviewNoteIdx, setLrPreviewNoteIdx] = useState(-1);
  const [lrReps, setLrReps] = useState(1);

  // Stage 3 (Rhythm & Tempo) state — uses the exact same unified passage
  const [speedPercent, setSpeedPercent] = useState(100);
  const [metronomeEnabled, setMetronomeEnabled] = useState(true);

  const rhythmNotes = activePassageNotes;

  const [rhythmState, setRhythmState] = useState<RhythmState>(() =>
    createIdleRhythmState(activePassageNotes, song.timeSignature),
  );
  const rhythmStateRef = useRef<RhythmState>(rhythmState);
  rhythmStateRef.current = rhythmState;

  const rhythmRafRef = useRef<number | null>(null);
  const lastClickBeatRef = useRef<number>(-9999);
  const metronomeRef = useRef(metronomeEnabled);
  metronomeRef.current = metronomeEnabled;

  // Prevent speaker reference tones from triggering microphone hits
  const muteEvalUntilRef = useRef<number>(0);

  // Dynamic calibrated parameters derived directly from the user's error margin (%)
  const calibrated = useMemo(
    () => computeCalibratedPracticeParams(errorMarginPercent, inputProfile),
    [errorMarginPercent, inputProfile],
  );

  const effectiveBpm = Math.max(
    35,
    Math.min(220, Math.round((song.bpm * speedPercent) / 100)),
  );

  const practiceConfig = useMemo<NoteByNoteConfig & SectionConfig>(
    () => ({
      toleranceCents: calibrated.toleranceCents,
      holdConfirmMs: calibrated.holdConfirmMs,
      repeatHoldCooldownMs: calibrated.repeatHoldCooldownMs,
      holdDropoutGraceMs: calibrated.holdDropoutGraceMs,
      attackGraceMs: calibrated.attackGraceMs,
      octaveShift,
      anyOctave,
    }),
    [calibrated, octaveShift, anyOctave],
  );
  const practiceConfigRef = useRef(practiceConfig);
  practiceConfigRef.current = practiceConfig;

  const rhythmConfig = useMemo<RhythmConfig>(
    () => ({
      bpm: effectiveBpm,
      timeSignature: song.timeSignature,
      toleranceCents: calibrated.toleranceCents,
      octaveShift,
      anyOctave,
    }),
    [
      effectiveBpm,
      song.timeSignature,
      calibrated.toleranceCents,
      octaveShift,
      anyOctave,
    ],
  );
  const rhythmConfigRef = useRef(rhythmConfig);
  rhythmConfigRef.current = rhythmConfig;

  const isPreviewRef = useRef(isPlayingPreview);
  isPreviewRef.current = isPlayingPreview;

  // Close any open modal on Escape
  useEffect(() => {
    if (!modeMenuOpen && !settingsMenuOpen && !songMetaModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModeMenuOpen(false);
        setSettingsMenuOpen(false);
        setSongMetaModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modeMenuOpen, settingsMenuOpen, songMetaModalOpen]);

  const clearLoopTimer = useCallback(() => {
    if (loopTimerRef.current !== null) {
      window.clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
  }, []);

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

    clearLoopTimer();
    sharedSynth.stopAll();
    setIsPlayingPreview(false);
    setEditMode(false);
    setEditNoteIndex(0);
    setUndoStack([]);
    setSongMetaModalOpen(false);
    setLoopBanner(null);
    setLrPhase('idle');
    setLrPreviewNoteIdx(-1);
    setLrReps(1);
    setSecReps(1);
    lastEditKindRef.current = null;

    setScopeUnit('measures');
    const nextNoteWindow: NoteWindow = {
      startIndex: 0,
      count: Math.min(3, Math.max(1, track.notes.length)),
    };
    setNoteWindow(nextNoteWindow);

    const nextChunk = defaultChunkSizeForSong(song.totalMeasures);
    setChunkSize(nextChunk);
    const initialRange = findFirstNonEmptyRange(
      track.notes,
      song.totalMeasures,
      nextChunk,
      1,
    );
    setSectionRange(initialRange);

    const passageNotes = extractSectionNotes(track.notes, initialRange);
    const freshNbn = createNoteByNoteState(passageNotes);
    nbnStateRef.current = freshNbn;
    setNbnState(freshNbn);
    setNbnReps(1);

    const freshSec = createSectionPracticeState(track.notes, initialRange);
    secStateRef.current = freshSec;
    setSecState(freshSec);

    resetRhythmIdle(passageNotes);
  }, [song.id, song.totalMeasures, rawTrack.id, track.notes, resetRhythmIdle, clearLoopTimer]);

  // Smoothly swap transposed note targets in place when adjusting key/semitones
  useEffect(() => {
    setNbnState((prev) => {
      const next: NoteByNoteState = {
        ...prev,
        notes: activePassageNotes,
        currentIndex: Math.min(
          prev.currentIndex,
          Math.max(0, activePassageNotes.length - 1),
        ),
        holdAccumMs: 0,
        holdDropoutMs: 0,
        wrongAccumMs: 0,
        holdProgress: 0,
      };
      nbnStateRef.current = next;
      return next;
    });

    setSecState((prev) => {
      const next: SectionPracticeState = {
        ...prev,
        sectionNotes: activePassageNotes,
        position: Math.min(
          prev.position,
          Math.max(0, activePassageNotes.length - 1),
        ),
        holdAccumMs: 0,
        holdDropoutMs: 0,
        wrongAccumMs: 0,
        holdProgress: 0,
      };
      secStateRef.current = next;
      return next;
    });
  }, [activePassageNotes]);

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
      clearLoopTimer();
      stopRhythmLoop();
      sharedSynth.stopAll();
      onRegisterFrameListener(null);
    };
  }, [onRegisterFrameListener, stopRhythmLoop, clearLoopTimer]);

  const applyTranspose = useCallback(
    (nextOctave: number, nextSemitone: number) => {
      const normalized = normalizeTransposition(nextOctave, nextSemitone);
      onUpdateTranspose(song.id, normalized);
    },
    [onUpdateTranspose, song.id],
  );

  const buildFreshSectionForNotes = useCallback(
    (notesForSec: ScoreNote[], fallbackRange: MeasureRange, noteKey?: string) => {
      if (noteKey) {
        return createSectionPracticeStateFromNotes(
          notesForSec,
          noteKey,
          fallbackRange,
        );
      }
      return createSectionPracticeState(track.notes, fallbackRange);
    },
    [track.notes],
  );

  const playNotesPreview = useCallback(
    (sourceNotes: ScoreNote[], targetRange: MeasureRange, noteKey?: string) => {
      if (sourceNotes.length === 0) return;

      const previewBpm = mode === 'rhythm' ? effectiveBpm : song.bpm;
      const secPerBeat = 60 / Math.max(30, previewBpm);
      const seq = sourceNotes.map((n, localIdx) => ({
        index: mode === 'rhythm' ? n.index : localIdx,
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
          if (mode === 'section') {
            const freshSec = buildFreshSectionForNotes(
              sourceNotes,
              targetRange,
              noteKey,
            );
            secStateRef.current = freshSec;
            setSecState(freshSec);
          } else if (mode === 'note-by-note') {
            const resetNbn = jumpNoteByNote(nbnStateRef.current, 0);
            nbnStateRef.current = resetNbn;
            setNbnState(resetNbn);
          } else {
            resetRhythmIdle(sourceNotes);
          }
        },
      });
    },
    [
      mode,
      effectiveBpm,
      song.bpm,
      octaveShift,
      a4Hz,
      buildFreshSectionForNotes,
      resetRhythmIdle,
    ],
  );

  const startListenRepeatCycle = useCallback(
    async (overrideNotes?: ScoreNote[], ensureMic = false) => {
      const targetNotes = overrideNotes ?? activePassageNotesRef.current;
      if (targetNotes.length === 0) return;

      clearLoopTimer();
      sharedSynth.stopAll();
      setIsPlayingPreview(false);

      if (ensureMic && micStatus !== 'listening') {
        await onStartMic();
      }

      const secPerBeat = 60 / Math.max(30, song.bpm);
      const seq = targetNotes.map((n) => ({
        index: n.index,
        midi: n.midi + octaveShift * 12,
        startSec: n.startBeat * secPerBeat,
        durationSec: n.durationBeats * secPerBeat,
      }));

      const fresh = createNoteByNoteState(targetNotes);
      nbnStateRef.current = fresh;
      setNbnState(fresh);

      setLrPhase('listening');
      lrPhaseRef.current = 'listening';
      setLrPreviewNoteIdx(targetNotes[0].index);
      setIsPlayingPreview(true);

      sharedSynth.playSequence(seq, {
        a4Hz,
        onNoteStart: (globalIdx) => setLrPreviewNoteIdx(globalIdx),
        onComplete: () => {
          setIsPlayingPreview(false);
          setLrPreviewNoteIdx(-1);
          muteEvalUntilRef.current = performance.now() + 260;
          const ready = createNoteByNoteState(targetNotes);
          nbnStateRef.current = ready;
          setNbnState(ready);
          setLrPhase('singing');
          lrPhaseRef.current = 'singing';
        },
      });
    },
    [clearLoopTimer, micStatus, onStartMic, song.bpm, octaveShift, a4Hz],
  );

  const startListenRepeatRef = useRef(startListenRepeatCycle);
  startListenRepeatRef.current = startListenRepeatCycle;

  const applySectionRange = useCallback(
    (nextRange: MeasureRange, syncChunkSize = false, autoPlay = false) => {
      clearLoopTimer();
      sharedSynth.stopAll();
      setIsPlayingPreview(false);
      setLoopBanner(null);

      const startMeasure = Math.max(
        1,
        Math.min(
          song.totalMeasures,
          Math.min(nextRange.startMeasure, nextRange.endMeasure),
        ),
      );
      const endMeasure = Math.max(
        1,
        Math.min(
          song.totalMeasures,
          Math.max(nextRange.startMeasure, nextRange.endMeasure),
        ),
      );
      const notesAfterEnd = track.notes.filter((n) => n.measure > endMeasure).length;
      const clampedExtra = Math.max(
        0,
        Math.min(notesAfterEnd, Math.round(nextRange.extraEndNotes ?? 0)),
      );
      let clamped: MeasureRange = {
        startMeasure,
        endMeasure,
        ...(clampedExtra > 0 ? { extraEndNotes: clampedExtra } : {}),
      };

      let passageNotes = extractSectionNotes(track.notes, clamped);
      if (passageNotes.length === 0 && track.notes.length > 0) {
        const span = Math.max(1, endMeasure - startMeasure + 1);
        clamped = findFirstNonEmptyRange(
          track.notes,
          song.totalMeasures,
          span,
          startMeasure,
        );
        passageNotes = extractSectionNotes(track.notes, clamped);
      }

      setScopeUnit('measures');
      setSectionRange(clamped);

      if (syncChunkSize) {
        const span = clamped.endMeasure - clamped.startMeasure + 1;
        setChunkSize(
          clamped.startMeasure === 1 && clamped.endMeasure === song.totalMeasures
            ? 'all'
            : span,
        );
      }

      const freshNbn = createNoteByNoteState(passageNotes);
      nbnStateRef.current = freshNbn;
      setNbnState(freshNbn);
      setNbnReps(1);

      const freshSec = createSectionPracticeState(track.notes, clamped);
      secStateRef.current = freshSec;
      setSecState(freshSec);
      setSecReps(1);

      resetRhythmIdle(passageNotes);

      if (autoPlay && passageNotes.length > 0) {
        playNotesPreview(passageNotes, clamped);
      }
    },
    [song.totalMeasures, track.notes, resetRhythmIdle, playNotesPreview, clearLoopTimer],
  );

  const applyNoteWindow = useCallback(
    (nextWindow: NoteWindow, autoPlay = false, forceNoteUnit = true) => {
      clearLoopTimer();
      sharedSynth.stopAll();
      setIsPlayingPreview(false);
      setLoopBanner(null);

      const norm = normalizeNoteWindow(nextWindow, track.notes.length);
      if (forceNoteUnit && mode !== 'listen-repeat') {
        setScopeUnit('notes');
      }
      setNoteWindow(norm);

      const passageNotes = extractNoteWindow(track.notes, norm);
      const noteKey = `notes-${norm.startIndex}-${norm.startIndex + passageNotes.length - 1}`;
      const fallbackRange: MeasureRange =
        passageNotes.length > 0
          ? {
              startMeasure: passageNotes[0].measure,
              endMeasure: passageNotes[passageNotes.length - 1].measure,
            }
          : sectionRange;

      const freshNbn = createNoteByNoteState(passageNotes);
      nbnStateRef.current = freshNbn;
      setNbnState(freshNbn);
      setNbnReps(1);

      const freshSec = createSectionPracticeStateFromNotes(
        passageNotes,
        noteKey,
        fallbackRange,
      );
      secStateRef.current = freshSec;
      setSecState(freshSec);
      setSecReps(1);

      resetRhythmIdle(passageNotes);

      if (mode === 'listen-repeat') {
        setLrReps(1);
        if (autoPlay && passageNotes.length > 0) {
          void startListenRepeatRef.current(passageNotes, false);
        } else {
          setLrPhase('idle');
          lrPhaseRef.current = 'idle';
          setLrPreviewNoteIdx(-1);
        }
      } else if (autoPlay && passageNotes.length > 0) {
        playNotesPreview(passageNotes, fallbackRange, noteKey);
      }
    },
    [
      clearLoopTimer,
      track.notes,
      mode,
      sectionRange,
      resetRhythmIdle,
      playNotesPreview,
    ],
  );

  const handleSelectChunkSize = useCallback(
    (nextSize: ChunkSizeOption) => {
      const normalized: ChunkSizeOption =
        nextSize === 'all' || nextSize >= song.totalMeasures
          ? 'all'
          : Math.max(1, Math.round(nextSize));
      setChunkSize(normalized);
      const nextRange = findFirstNonEmptyRange(
        track.notes,
        song.totalMeasures,
        normalized,
        sectionRange.startMeasure,
      );
      applySectionRange(nextRange);
    },
    [track.notes, song.totalMeasures, sectionRange.startMeasure, applySectionRange],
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
          editModeRef.current ||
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

        if (res.event === 'note-hit') {
          setLoopBanner(null);
        }

        if (res.event === 'completed') {
          sharedSynth.playSuccessChime(true);
          onUpdateProgress(song.id, { noteByNoteCompleted: true });

          if (autoLoopRef.current) {
            const total = Math.max(1, res.state.notes.length);
            const pct = Math.round((res.state.firstTryHits / total) * 100);
            const errs = res.state.totalErrors;
            setLoopBanner({
              title: '✓ Bloco concluído — voltando ao início!',
              detail: `${pct}% de primeira · ${
                errs === 0 ? 'sem erros' : `${errs} ${errs === 1 ? 'ajuste' : 'ajustes'}`
              }`,
              scorePct: pct,
            });
            muteEvalUntilRef.current = performance.now() + 1250;
            clearLoopTimer();
            loopTimerRef.current = window.setTimeout(() => {
              loopTimerRef.current = null;
              const fresh = createNoteByNoteState(activePassageNotesRef.current);
              nbnStateRef.current = fresh;
              setNbnState(fresh);
              setNbnReps((r) => r + 1);
            }, 1100);
          }
        }
      });
      return () => onRegisterFrameListener(null);
    }

    if (mode === 'section') {
      onRegisterFrameListener((frame) => {
        if (
          editModeRef.current ||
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

        if (res.event === 'note-hit') {
          setLoopBanner(null);
        }

        if (res.event === 'section-passed') {
          sharedSynth.playSuccessChime(true);
          onUpdateProgress(song.id, {
            masteredSections: [res.state.sectionKey],
          });

          if (autoLoopRef.current) {
            setLoopBanner({
              title: '✓ Sequência limpa — repetindo!',
              detail: `${res.state.sectionNotes.length}/${res.state.sectionNotes.length} notas seguidas sem erro`,
              scorePct: 100,
            });
            muteEvalUntilRef.current = performance.now() + 1250;
            clearLoopTimer();
            const curKey = res.state.sectionKey;
            const curRange = res.state.range;
            loopTimerRef.current = window.setTimeout(() => {
              loopTimerRef.current = null;
              const fresh = createSectionPracticeStateFromNotes(
                activePassageNotesRef.current,
                curKey,
                curRange,
              );
              secStateRef.current = fresh;
              setSecState(fresh);
              setSecReps((r) => r + 1);
            }, 1100);
          }
        }
      });
      return () => onRegisterFrameListener(null);
    }

    if (mode === 'listen-repeat') {
      onRegisterFrameListener((frame) => {
        if (
          editModeRef.current ||
          isPreviewRef.current ||
          lrPhaseRef.current !== 'singing' ||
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

        if (res.event === 'note-hit') {
          setLoopBanner(null);
        }

        if (res.event === 'completed') {
          sharedSynth.playSuccessChime(true);
          const total = Math.max(1, res.state.notes.length);
          const pct = Math.round((res.state.firstTryHits / total) * 100);
          const errs = res.state.totalErrors;

          if (autoLoopRef.current) {
            setLoopBanner({
              title: '✓ Muito bem — ouvindo de novo!',
              detail: `${pct}% de primeira · ${
                errs === 0 ? 'sem erros' : `${errs} ${errs === 1 ? 'ajuste' : 'ajustes'}`
              }`,
              scorePct: pct,
            });
            muteEvalUntilRef.current = performance.now() + 1250;
            clearLoopTimer();
            loopTimerRef.current = window.setTimeout(() => {
              loopTimerRef.current = null;
              setLrReps((r) => r + 1);
              void startListenRepeatRef.current(activePassageNotesRef.current, false);
            }, 1100);
          } else {
            setLrPhase('completed');
            lrPhaseRef.current = 'completed';
          }
        }
      });
      return () => onRegisterFrameListener(null);
    }

    if (mode === 'rhythm') {
      onRegisterFrameListener((frame) => {
        if (editModeRef.current) return;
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
    clearLoopTimer,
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
    clearLoopTimer();
    sharedSynth.stopAll();
    setIsPlayingPreview(false);
    setLoopBanner(null);
    stopRhythmLoop();
    if (nextMode !== 'rhythm' && rhythmStateRef.current.phase !== 'idle') {
      resetRhythmIdle(rhythmNotes);
    }

    if (nextMode === 'listen-repeat') {
      const anchorStart =
        activePassageNotes.length > 0 ? activePassageNotes[0].index : 0;
      const nextWin = normalizeNoteWindow(
        { startIndex: anchorStart, count: noteWindow.count },
        track.notes.length,
      );
      setNoteWindow(nextWin);
      const lrNotes = extractNoteWindow(track.notes, nextWin);
      const freshNbn = createNoteByNoteState(lrNotes);
      nbnStateRef.current = freshNbn;
      setNbnState(freshNbn);
      setLrPhase('idle');
      lrPhaseRef.current = 'idle';
      setLrPreviewNoteIdx(-1);
      setLrReps(1);
    } else if (mode === 'listen-repeat') {
      const targetNotes =
        scopeUnit === 'notes'
          ? extractNoteWindow(track.notes, noteWindow)
          : extractSectionNotes(track.notes, sectionRange);
      const freshNbn = createNoteByNoteState(targetNotes);
      nbnStateRef.current = freshNbn;
      setNbnState(freshNbn);
      const freshSec =
        scopeUnit === 'notes'
          ? createSectionPracticeStateFromNotes(
              targetNotes,
              `notes-${noteWindow.startIndex}-${noteWindow.startIndex + targetNotes.length - 1}`,
              sectionRange,
            )
          : createSectionPracticeState(track.notes, sectionRange);
      secStateRef.current = freshSec;
      setSecState(freshSec);
      resetRhythmIdle(targetNotes);
    }

    setMode(nextMode);
  };

  const handleRepeatNbn = (incrementRep = false) => {
    clearLoopTimer();
    sharedSynth.stopAll();
    setIsPlayingPreview(false);
    setLoopBanner(null);
    const fresh = createNoteByNoteState(activePassageNotes);
    nbnStateRef.current = fresh;
    setNbnState(fresh);
    if (incrementRep) {
      setNbnReps((r) => r + 1);
    }
  };

  const handleRestartSection = (incrementRep = false) => {
    clearLoopTimer();
    sharedSynth.stopAll();
    setIsPlayingPreview(false);
    setLoopBanner(null);
    const noteKey = isNoteScope
      ? `notes-${noteWindow.startIndex}-${noteWindow.startIndex + activePassageNotes.length - 1}`
      : undefined;
    const fresh = buildFreshSectionForNotes(
      activePassageNotes,
      sectionRange,
      noteKey,
    );
    secStateRef.current = fresh;
    setSecState(fresh);
    if (incrementRep) {
      setSecReps((r) => r + 1);
    }
  };

  const resetCursorToPassageStart = useCallback(() => {
    if (mode === 'section') {
      const noteKey = isNoteScope
        ? `notes-${noteWindow.startIndex}-${noteWindow.startIndex + activePassageNotes.length - 1}`
        : undefined;
      const freshSec = buildFreshSectionForNotes(
        activePassageNotes,
        sectionRange,
        noteKey,
      );
      secStateRef.current = freshSec;
      setSecState(freshSec);
    } else if (mode === 'note-by-note') {
      const resetNbn = jumpNoteByNote(nbnStateRef.current, 0);
      nbnStateRef.current = resetNbn;
      setNbnState(resetNbn);
    } else if (mode === 'listen-repeat') {
      setLrPhase('idle');
      lrPhaseRef.current = 'idle';
      setLrPreviewNoteIdx(-1);
    } else {
      resetRhythmIdle(rhythmNotes);
    }
  }, [
    mode,
    isNoteScope,
    noteWindow.startIndex,
    activePassageNotes,
    buildFreshSectionForNotes,
    sectionRange,
    resetRhythmIdle,
    rhythmNotes,
  ]);

  const handleTogglePreview = () => {
    if (isPlayingPreview) {
      sharedSynth.stopAll();
      setIsPlayingPreview(false);
      muteEvalUntilRef.current = performance.now() + 260;
      resetCursorToPassageStart();
      return;
    }

    const sourceNotes =
      mode === 'rhythm' ? rhythmNotes : activePassageNotes;
    const noteKey = isNoteScope
      ? `notes-${noteWindow.startIndex}-${noteWindow.startIndex + activePassageNotes.length - 1}`
      : undefined;
    playNotesPreview(sourceNotes, sectionRange, noteKey);
  };

  const isSectionMode = mode === 'section';
  const isRhythmMode = mode === 'rhythm';
  const isListenRepeatMode = mode === 'listen-repeat';
  const isRhythmActive =
    rhythmState.phase === 'count-in' || rhythmState.phase === 'running';

  const activeScoreNote: ScoreNote | undefined = isSectionMode
    ? secState.sectionNotes[secState.position]
    : isRhythmMode
      ? track.notes[rhythmState.activeNoteIndex]
      : isListenRepeatMode && lrPhase === 'listening' && lrPreviewNoteIdx >= 0
        ? track.notes[lrPreviewNoteIdx]
        : nbnState.notes[nbnState.currentIndex];

  const sheetActiveNoteIndex =
    isListenRepeatMode && lrPhase === 'listening' && lrPreviewNoteIdx >= 0
      ? lrPreviewNoteIdx
      : activeScoreNote
        ? activeScoreNote.index
        : -1;
  const sheetNoteStatuses = isSectionMode
    ? secState.noteStatuses
    : isRhythmMode
      ? rhythmState.noteStatuses
      : isListenRepeatMode && lrPhase === 'listening'
        ? {}
        : nbnState.noteStatuses;
  const sheetNoteBadges = isRhythmMode ? rhythmState.noteBadges : undefined;
  const sheetHoldProgress = isSectionMode
    ? secState.holdProgress
    : isRhythmMode || (isListenRepeatMode && lrPhase !== 'singing')
      ? 0
      : nbnState.holdProgress;

  const rhythmLiveMatch =
    isRhythmMode && liveMidiFloat !== null && activeScoreNote
      ? evaluatePitchAgainstTarget(liveMidiFloat, activeScoreNote.midi, {
          toleranceCents: calibrated.toleranceCents,
          octaveShift,
          anyOctave,
        })
      : null;

  const activeMatch = isSectionMode
    ? secState.lastMatch
    : isRhythmMode
      ? rhythmLiveMatch
      : isListenRepeatMode && lrPhase !== 'singing'
        ? null
        : nbnState.lastMatch;

  const activeDirection = isSectionMode
    ? activeMatch?.direction ?? 'idle'
    : isRhythmMode
      ? rhythmLiveMatch?.direction ?? 'idle'
      : isListenRepeatMode && lrPhase !== 'singing'
        ? 'idle'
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
  const isTransposed = octaveShift !== 0 || semitoneShift !== 0;

  const masteredSet = useMemo(
    () => new Set(song.progress?.masteredSections ?? []),
    [song.progress?.masteredSections],
  );

  const passageLabel = isNoteScope
    ? formatNoteWindowLabel(noteWindow, track.notes.length)
    : formatPassageLabel(sectionRange, song.totalMeasures);
  const extraEndNotes = Math.max(0, Math.round(sectionRange.extraEndNotes ?? 0));
  const maxExtraEndNotes = useMemo(
    () => track.notes.filter((n) => n.measure > sectionRange.endMeasure).length,
    [track.notes, sectionRange.endMeasure],
  );

  // Build guidance text & visual tone (100% percentage-based, zero cents)
  let coachTone = 'waiting';
  let guidanceText = '';

  if (mode === 'note-by-note') {
    coachTone = nbnState.liveState;
    const firstTryPct =
      nbnState.notes.length > 0
        ? Math.round((nbnState.firstTryHits / nbnState.notes.length) * 100)
        : 100;

    if (nbnState.notes.length === 0) {
      guidanceText = 'Este trecho não possui notas — escolha outro intervalo.';
    } else if (nbnState.completed) {
      guidanceText = `✓ ${passageLabel} concluído! Precisão de 1ª tentativa: ${firstTryPct}%`;
    } else if (!isListening) {
      guidanceText = `Ative o microfone para praticar ${passageLabel} (${currentNoteLabel})`;
    } else if (nbnState.lastMatch) {
      guidanceText = formatPitchGuidance(
        nbnState.lastMatch,
        currentNoteLabel,
        notation,
      );
      if (nbnState.liveState === 'wrong') {
        guidanceText += ' · ajuste para avançar';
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
        'Este intervalo não possui notas — escolha outro trecho.';
    } else if (secState.passed) {
      guidanceText = `✓ ${passageLabel} dominado sem erros (${secState.sectionNotes.length}/${secState.sectionNotes.length} notas em sequência)!`;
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
      guidanceText = `Ative o microfone para tocar ${passageLabel} em sequência (${secState.sectionNotes.length} notas)`;
    } else if (secState.lastMatch) {
      guidanceText = formatPitchGuidance(
        secState.lastMatch,
        currentNoteLabel,
        notation,
      );
    } else {
      guidanceText = `Sequência ${secState.currentStreak}/${secState.sectionNotes.length} · aguardando ${currentNoteLabel}...`;
    }
  } else if (mode === 'listen-repeat') {
    if (lrPhase === 'listening') {
      coachTone = 'waiting';
      guidanceText = `♪ Ouça com atenção (${activePassageNotes.length} ${activePassageNotes.length === 1 ? 'nota' : 'notas'})...`;
    } else if (lrPhase === 'idle') {
      coachTone = 'waiting';
      guidanceText = `Toque em "Iniciar Ouça e Cante" para ouvir ${activePassageNotes.length} ${activePassageNotes.length === 1 ? 'nota' : 'notas'} e repetir`;
    } else if (lrPhase === 'completed') {
      coachTone = 'completed';
      guidanceText = `✓ ${passageLabel} repetido com sucesso!`;
    } else {
      coachTone = nbnState.liveState;
      if (!isListening) {
        guidanceText = `Ative o microfone para repetir ${currentNoteLabel}`;
      } else if (nbnState.lastMatch) {
        guidanceText = formatPitchGuidance(
          nbnState.lastMatch,
          currentNoteLabel,
          notation,
        );
        if (nbnState.liveState === 'wrong') {
          guidanceText += ' · ajuste para avançar';
        }
      } else {
        guidanceText = `Sua vez! Cante ${currentNoteLabel} (${Math.min(nbnState.currentIndex + 1, nbnState.notes.length)}/${nbnState.notes.length})`;
      }
    }
  }

  // Percentage-based target meter (-100%..+100%, sweet spot width = errorMarginPercent%)
  const rawDevPct = activeMatch?.deviationPercent ?? null;
  const clampedDevPct =
    rawDevPct !== null ? Math.max(-100, Math.min(100, rawDevPct)) : 0;
  const pointerPercent = 50 + clampedDevPct / 2;
  const sweetWidthPercent = Math.min(100, errorMarginPercent);

  const nbnCompletedCount = Object.values(nbnState.noteStatuses).filter(
    (s) => s === 'hit',
  ).length;
  const nbnProgressPct =
    nbnState.notes.length > 0
      ? Math.round((nbnCompletedCount / nbnState.notes.length) * 100)
      : 0;
  const nbnFirstTryPct =
    nbnState.notes.length > 0
      ? Math.round((nbnState.firstTryHits / nbnState.notes.length) * 100)
      : 100;

  const currentSpan = Math.max(
    1,
    sectionRange.endMeasure - sectionRange.startMeasure + 1,
  );
  const prevMeasureRange = useMemo(
    () => getPrevPassageRange(sectionRange, song.totalMeasures, track.notes),
    [sectionRange, song.totalMeasures, track.notes],
  );
  const nextMeasureRange = useMemo(
    () => getNextPassageRange(sectionRange, song.totalMeasures, track.notes),
    [sectionRange, song.totalMeasures, track.notes],
  );
  const prevNoteWin = useMemo(
    () => getPrevNoteWindow(noteWindow, track.notes.length),
    [noteWindow, track.notes.length],
  );
  const nextNoteWin = useMemo(
    () => getNextNoteWindow(noteWindow, track.notes.length),
    [noteWindow, track.notes.length],
  );

  const canGoPrevPassage = isNoteScope
    ? prevNoteWin !== null
    : prevMeasureRange !== null;
  const canGoNextPassage = isNoteScope
    ? nextNoteWin !== null
    : nextMeasureRange !== null;
  const nextPassageLabel = isNoteScope
    ? nextNoteWin
      ? formatNoteWindowLabel(nextNoteWin, track.notes.length)
      : null
    : nextMeasureRange
      ? formatPassageLabel(nextMeasureRange, song.totalMeasures)
      : null;

  const handleGoPrevPassage = (autoPlay = false) => {
    if (isNoteScope) {
      if (prevNoteWin) applyNoteWindow(prevNoteWin, autoPlay);
    } else if (prevMeasureRange) {
      applySectionRange(prevMeasureRange, false, autoPlay);
    }
  };

  const handleGoNextPassage = (autoPlay = true) => {
    if (isNoteScope) {
      if (nextNoteWin) applyNoteWindow(nextNoteWin, autoPlay);
    } else if (nextMeasureRange) {
      applySectionRange(nextMeasureRange, false, autoPlay);
    }
  };

  const handleToggleAutoLoop = () => {
    setAutoLoop((prev) => {
      const next = !prev;
      autoLoopRef.current = next;
      if (!next) {
        clearLoopTimer();
        setLoopBanner(null);
      }
      return next;
    });
  };

  const handleStopListenRepeat = () => {
    clearLoopTimer();
    sharedSynth.stopAll();
    setIsPlayingPreview(false);
    muteEvalUntilRef.current = performance.now() + 260;
    setLrPhase('idle');
    lrPhaseRef.current = 'idle';
    setLrPreviewNoteIdx(-1);
  };

  const handleSelectScopeUnit = (unit: 'measures' | 'notes') => {
    if (unit === scopeUnit) return;
    if (unit === 'notes') {
      const anchorIdx =
        activeScoreNote?.index ??
        (activePassageNotes.length > 0 ? activePassageNotes[0].index : 0);
      applyNoteWindow(
        { startIndex: anchorIdx, count: noteWindow.count },
        false,
        true,
      );
    } else {
      const anchorMeasure =
        activeScoreNote?.measure ??
        (activePassageNotes.length > 0
          ? activePassageNotes[0].measure
          : sectionRange.startMeasure);
      const nextRange = findFirstNonEmptyRange(
        track.notes,
        song.totalMeasures,
        chunkSize === 'all' ? 'all' : currentSpan,
        anchorMeasure,
      );
      applySectionRange(nextRange, false, false);
    }
  };

  const availableChunkSizes = useMemo<
    Array<{ value: ChunkSizeOption; label: string }>
  >(() => {
    const opts: Array<{ value: ChunkSizeOption; label: string }> = [
      { value: 1, label: '1 comp.' },
      { value: 2, label: '2 comp.' },
    ];
    if (song.totalMeasures >= 4) opts.push({ value: 4, label: '4 comp.' });
    if (song.totalMeasures >= 5) opts.push({ value: 5, label: '5 comp.' });
    if (song.totalMeasures >= 8) opts.push({ value: 8, label: '8 comp.' });
    opts.push({ value: 'all', label: 'Inteira' });
    return opts;
  }, [song.totalMeasures]);

  // Live sung note label & human-friendly distance readout for both HUD and on-staff pill
  const liveNoteLabel = useMemo(() => {
    if (liveMidiFloat === null) return null;
    return formatMidiNote(Math.round(liveMidiFloat), notation).full;
  }, [liveMidiFloat, notation]);

  const liveDistanceText = useMemo(() => {
    if (isListenRepeatMode && lrPhase === 'listening') return '♪ Ouvindo...';
    if (!activeMatch) return isListening ? 'Cante ou toque...' : 'Microfone pausado';
    if (activeMatch.isMatch) return '✓ Afinado!';
    const absSemitones = Math.abs(activeMatch.semitonesOff);
    const arrow = activeMatch.direction === 'flat' ? '↑ Suba' : '↓ Desça';
    if (absSemitones >= 1) {
      const roundedSt = Math.round(absSemitones * 10) / 10;
      const unit = roundedSt === 1 ? 'semitom' : 'semitons';
      return `${arrow} · ${roundedSt} ${unit}`;
    }
    const absPct = Math.abs(Math.round(activeMatch.deviationPercent));
    return `${arrow} · ${absPct}%`;
  }, [activeMatch, isListening, isListenRepeatMode, lrPhase]);

  const isStage1Completed =
    !autoLoop &&
    mode === 'note-by-note' &&
    nbnState.completed &&
    nbnState.notes.length > 0;
  const isStage2Passed =
    !autoLoop &&
    mode === 'section' &&
    secState.passed &&
    secState.sectionNotes.length > 0;
  const isListenRepeatCompleted =
    !autoLoop &&
    mode === 'listen-repeat' &&
    lrPhase === 'completed' &&
    nbnState.notes.length > 0;
  const isBlockFinished =
    isStage1Completed || isStage2Passed || isListenRepeatCompleted;

  const isSheetCompleted =
    !editMode &&
    ((mode === 'note-by-note' &&
      nbnState.completed &&
      nbnState.notes.length > 0) ||
      (mode === 'section' &&
        secState.passed &&
        secState.sectionNotes.length > 0) ||
      (mode === 'listen-repeat' &&
        (lrPhase === 'completed' ||
          (lrPhase === 'singing' && nbnState.completed)) &&
        nbnState.notes.length > 0) ||
      (mode === 'rhythm' && rhythmState.phase === 'finished'));

  const sheetCompletedLabel =
    mode === 'rhythm'
      ? '✓ Validação concluída!'
      : mode === 'section'
        ? autoLoop
          ? '✓ Sequência limpa · Repetindo...'
          : '✓ Sequência limpa!'
        : mode === 'listen-repeat'
          ? autoLoop
            ? '✓ Muito bem · Ouvindo de novo...'
            : '✓ Trecho repetido!'
          : autoLoop
            ? '✓ Concluído · Repetindo...'
            : '✓ Trecho concluído!';

  const safeEditIndex =
    track.notes.length === 0
      ? -1
      : Math.max(0, Math.min(track.notes.length - 1, editNoteIndex));
  const selectedEditNote =
    safeEditIndex >= 0 ? track.notes[safeEditIndex] : undefined;
  const selectedEditLabel = selectedEditNote
    ? formatNoteSpelling(
        selectedEditNote.step,
        selectedEditNote.alter,
        selectedEditNote.octave + octaveShift,
        notation,
      )
    : '—';

  const commitSongEdit = useCallback(
    (nextSong: Song, editKind: string) => {
      if (nextSong === song) return;
      if (lastEditKindRef.current !== editKind) {
        setUndoStack((prev) => [...prev.slice(-29), song]);
        lastEditKindRef.current = editKind;
      }
      onUpdateSong(nextSong);
    },
    [song, onUpdateSong],
  );

  const handleEnterEditMode = () => {
    if (isRhythmActive) return;
    clearLoopTimer();
    sharedSynth.stopAll();
    setIsPlayingPreview(false);
    setModeMenuOpen(false);
    setSettingsMenuOpen(false);
    const startIdx = activeScoreNote ? activeScoreNote.index : 0;
    setEditNoteIndex(
      track.notes.length === 0
        ? -1
        : Math.max(0, Math.min(track.notes.length - 1, startIdx)),
    );
    lastEditKindRef.current = null;
    setEditMode(true);
  };

  const handleExitEditMode = () => {
    sharedSynth.stopAll();
    setIsPlayingPreview(false);
    setSongMetaModalOpen(false);
    setEditMode(false);
    lastEditKindRef.current = null;
    if (isNoteScope) {
      applyNoteWindow(noteWindow, false, mode !== 'listen-repeat');
    } else {
      applySectionRange(sectionRange);
    }
  };

  const handleUndoEdit = () => {
    if (undoStack.length === 0) return;
    sharedSynth.stopAll();
    setIsPlayingPreview(false);
    const prevSong = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    lastEditKindRef.current = null;
    onUpdateSong(prevSong);
    const prevTrack = getActiveTrack(prevSong);
    setEditNoteIndex((cur) =>
      prevTrack.notes.length === 0
        ? -1
        : Math.max(0, Math.min(prevTrack.notes.length - 1, cur)),
    );
  };

  const handleEditPitch = (deltaSemitones: number) => {
    if (safeEditIndex < 0) return;
    const nextSong = shiftNotePitch(song, rawTrack.id, safeEditIndex, deltaSemitones);
    if (nextSong === song) return;
    commitSongEdit(nextSong, `pitch-${Date.now()}`);
    const nextRawTrack = getActiveTrack(nextSong);
    const updatedNote = nextRawTrack.notes[safeEditIndex];
    if (updatedNote) {
      playReferenceNote(updatedNote.midi + semitoneShift + octaveShift * 12);
    }
  };

  const handleEditDuration = (durationType: NoteDurationType, dotted: boolean) => {
    if (safeEditIndex < 0) return;
    const nextSong = setNoteDuration(
      song,
      rawTrack.id,
      safeEditIndex,
      durationType,
      dotted,
    );
    commitSongEdit(nextSong, `dur-${Date.now()}`);
  };

  const handleEditLyric = (nextLyric: string) => {
    if (safeEditIndex < 0) return;
    const nextSong = setNoteLyric(song, rawTrack.id, safeEditIndex, nextLyric);
    commitSongEdit(nextSong, `lyric-${safeEditIndex}`);
  };

  const handleInsertNote = () => {
    const { song: nextSong, insertedIndex } = insertNoteAfter(
      song,
      rawTrack.id,
      safeEditIndex,
    );
    commitSongEdit(nextSong, `insert-${Date.now()}`);
    if (insertedIndex >= 0) {
      setEditNoteIndex(insertedIndex);
      const nextRawTrack = getActiveTrack(nextSong);
      const inserted = nextRawTrack.notes[insertedIndex];
      if (inserted) {
        playReferenceNote(inserted.midi + semitoneShift + octaveShift * 12);
      }
    }
  };

  const handleDeleteNote = (deleteMode: 'rest' | 'ripple') => {
    if (safeEditIndex < 0) return;
    const { song: nextSong, nextSelectedIndex } = deleteNote(
      song,
      rawTrack.id,
      safeEditIndex,
      deleteMode,
    );
    commitSongEdit(nextSong, `del-${Date.now()}`);
    setEditNoteIndex(nextSelectedIndex);
  };

  const handleOpenSongMeta = () => {
    setDraftTitle(song.title);
    setDraftBpm(song.bpm);
    setSongMetaModalOpen(true);
  };

  const handleSaveSongMeta = () => {
    const nextSong = updateSongMetadata(song, {
      title: draftTitle,
      bpm: draftBpm,
    });
    commitSongEdit(nextSong, `meta-${Date.now()}`);
    setSongMetaModalOpen(false);
  };

  const handleToggleEditPreview = () => {
    if (isPlayingPreview) {
      sharedSynth.stopAll();
      setIsPlayingPreview(false);
      return;
    }
    if (track.notes.length === 0) return;
    const startIdx = Math.max(0, safeEditIndex);
    const slice = track.notes.slice(startIdx, startIdx + 24);
    const secPerBeat = 60 / Math.max(30, song.bpm);
    const seq = slice.map((n) => ({
      index: n.index,
      midi: n.midi + octaveShift * 12,
      startSec: n.startBeat * secPerBeat,
      durationSec: n.durationBeats * secPerBeat,
    }));

    setIsPlayingPreview(true);
    sharedSynth.playSequence(seq, {
      a4Hz,
      onNoteStart: (idx) => setEditNoteIndex(idx),
      onComplete: () => {
        setIsPlayingPreview(false);
        setEditNoteIndex(startIdx);
      },
    });
  };

  const handleNoteClick = (note: ScoreNote) => {
    if (isRhythmActive) return;
    if (editMode) {
      sharedSynth.stopAll();
      setIsPlayingPreview(false);
      playReferenceNote(note.midi + octaveShift * 12);
      setEditNoteIndex(note.index);
      return;
    }

    if (mode === 'listen-repeat' && lrPhase === 'listening') {
      handleStopListenRepeat();
    }

    playReferenceNote(note.midi + octaveShift * 12);

    if (isNoteScope) {
      const isInsideWindow =
        activeNoteIndexRange !== null &&
        note.index >= activeNoteIndexRange.startIndex &&
        note.index <= activeNoteIndexRange.endIndex;
      if (!isInsideWindow) {
        applyNoteWindow(
          { startIndex: note.index, count: noteWindow.count },
          false,
          mode !== 'listen-repeat',
        );
        return;
      }
      if (mode === 'note-by-note' || (mode === 'listen-repeat' && lrPhase === 'singing')) {
        const jumped = jumpNoteByGlobalIndex(nbnStateRef.current, note.index);
        nbnStateRef.current = jumped;
        setNbnState(jumped);
      }
      return;
    }

    if (mode === 'note-by-note') {
      const jumped = jumpNoteByGlobalIndex(nbnStateRef.current, note.index);
      nbnStateRef.current = jumped;
      setNbnState(jumped);
    }
  };

  const handleMeasureClick = (measureNum: number) => {
    if (isRhythmActive || editMode) return;
    if (isNoteScope) {
      const targetIdx = track.notes.findIndex((n) => n.measure >= measureNum);
      if (targetIdx >= 0) {
        applyNoteWindow(
          { startIndex: targetIdx, count: noteWindow.count },
          false,
          mode !== 'listen-repeat',
        );
      }
      return;
    }

    if (measureNum < sectionRange.startMeasure) {
      applySectionRange(
        {
          startMeasure: measureNum,
          endMeasure: sectionRange.endMeasure,
        },
        true,
      );
    } else if (measureNum > sectionRange.endMeasure) {
      applySectionRange(
        {
          startMeasure: sectionRange.startMeasure,
          endMeasure: measureNum,
        },
        true,
      );
    } else {
      applySectionRange(
        { startMeasure: measureNum, endMeasure: measureNum },
        true,
      );
    }
  };

  const handlePracticeWeakMeasure = (measureNum: number) => {
    const start = Math.max(1, measureNum);
    const end = Math.min(song.totalMeasures, measureNum + 1);
    handleSwitchMode('section');
    applySectionRange({ startMeasure: start, endMeasure: end }, true, true);
  };

  const handleGoToFirstBlock = () => {
    if (isNoteScope) {
      applyNoteWindow(
        { startIndex: 0, count: noteWindow.count },
        true,
        mode !== 'listen-repeat',
      );
      return;
    }
    const firstRange = findFirstNonEmptyRange(
      track.notes,
      song.totalMeasures,
      chunkSize === 'all' ? 'all' : currentSpan,
      1,
    );
    applySectionRange(firstRange, false, true);
  };

  const PRACTICE_MODES: ReadonlyArray<{
    id: PracticeMode;
    step: string;
    label: string;
    shortLabel: string;
    description: string;
  }> = [
    {
      id: 'note-by-note',
      step: '1',
      label: 'Nota a Nota',
      shortLabel: '1. Nota a Nota',
      description: 'Avança automaticamente a cada nota afinada.',
    },
    {
      id: 'section',
      step: '2',
      label: 'Sequência',
      shortLabel: '2. Sequência',
      description: 'Acerte o trecho inteiro seguido sem errar.',
    },
    {
      id: 'rhythm',
      step: '3',
      label: 'Tempo & Ritmo',
      shortLabel: '3. Tempo & Ritmo',
      description: 'Validação com metrônomo, entrada e duração.',
    },
    {
      id: 'listen-repeat',
      step: '4',
      label: 'Ouça e Cante',
      shortLabel: '4. Ouça e Cante',
      description: 'O app toca a quantidade escolhida de notas e você repete em seguida.',
    },
  ];

  const currentModeInfo =
    PRACTICE_MODES.find((m) => m.id === mode) ?? PRACTICE_MODES[0];

  return (
    <div className="practice-view compact-fit">
      {/* Single-Row Top Bar (Practice Mode vs. Score Edit Mode) */}
      {editMode ? (
        <div className="practice-topbar edit-topbar">
          <button
            type="button"
            className="topbar-done-btn"
            onClick={handleExitEditMode}
          >
            ✓ Concluir
          </button>

          <button
            type="button"
            className="topbar-song-meta-btn"
            onClick={handleOpenSongMeta}
            title="Editar título e BPM da música"
          >
            <span className="topbar-mode-label">
              {song.title} · {song.bpm} BPM
            </span>
            <span className="topbar-caret" aria-hidden="true">✎</span>
          </button>

          <button
            type="button"
            className="topbar-undo-btn"
            disabled={undoStack.length === 0}
            onClick={handleUndoEdit}
            title="Desfazer última alteração"
            aria-label="Desfazer última alteração"
          >
            ↺{undoStack.length > 0 ? ` (${undoStack.length})` : ''}
          </button>
        </div>
      ) : (
        <div className="practice-topbar with-edit">
          <button
            type="button"
            className="topbar-home-btn"
            onClick={onGoToRepertoire}
            title="Voltar ao Repertório"
            aria-label="Voltar ao Repertório"
          >
            <span aria-hidden="true">⌂</span>
            <span className="topbar-home-label">Repertório</span>
          </button>

          <button
            type="button"
            className="topbar-mode-btn"
            aria-haspopup="dialog"
            aria-expanded={modeMenuOpen}
            disabled={isRhythmActive}
            onClick={() => setModeMenuOpen(true)}
            title="Escolher modo de treino"
          >
            <span className="topbar-mode-label">{currentModeInfo.shortLabel}</span>
            <span className="topbar-caret" aria-hidden="true">▾</span>
          </button>

          <button
            type="button"
            className="topbar-edit-btn"
            disabled={isRhythmActive}
            onClick={handleEnterEditMode}
            title="Editar notas, durações, letras e BPM da partitura"
            aria-label="Editar partitura"
          >
            <span aria-hidden="true">✎</span>
          </button>

          <button
            type="button"
            className={`topbar-settings-btn ${isTransposed || anyOctave || !isWholeSongRange ? 'has-config' : ''}`}
            aria-haspopup="dialog"
            aria-expanded={settingsMenuOpen}
            disabled={isRhythmActive}
            onClick={() => setSettingsMenuOpen(true)}
            title="Abrir configurações do treino (Trecho, Oitava, Tom, Rigor)"
            aria-label="Configurações do treino"
          >
            <span aria-hidden="true">⚙</span>
            <span>Ajustes</span>
          </button>
        </div>
      )}

      {/* MODAL: Song Metadata Editor (Title & BPM inside Edit Mode) */}
      {songMetaModalOpen && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSongMetaModalOpen(false);
          }}
        >
          <div
            className="transpose-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Editar informações da música"
          >
            <div className="modal-header">
              <div>
                <h3>Informações da Música</h3>
                <p>Alterações salvas automaticamente no dispositivo.</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setSongMetaModalOpen(false)}
                aria-label="Fechar"
              >
                ✕
              </button>
            </div>

            <div className="modal-section">
              <label className="modal-range-field">
                <span>Título</span>
                <input
                  type="text"
                  className="editor-text-input"
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  placeholder="Nome da música"
                />
              </label>
            </div>

            <div className="modal-section">
              <div className="modal-section-head">
                <span>Andamento (BPM)</span>
                <span className="modal-key-tag">{draftBpm} BPM</span>
              </div>
              <div className="tone-modal-bar">
                <button
                  type="button"
                  className="tone-step-btn"
                  onClick={() =>
                    setDraftBpm((v) => Math.max(MIN_EDIT_BPM, v - 5))
                  }
                >
                  −5
                </button>
                <button
                  type="button"
                  className="tone-step-btn half"
                  onClick={() =>
                    setDraftBpm((v) => Math.max(MIN_EDIT_BPM, v - 1))
                  }
                >
                  −1
                </button>
                <input
                  type="number"
                  className="editor-bpm-input"
                  min={MIN_EDIT_BPM}
                  max={MAX_EDIT_BPM}
                  value={draftBpm}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isFinite(n)) setDraftBpm(n);
                  }}
                />
                <button
                  type="button"
                  className="tone-step-btn half"
                  onClick={() =>
                    setDraftBpm((v) => Math.min(MAX_EDIT_BPM, v + 1))
                  }
                >
                  +1
                </button>
                <button
                  type="button"
                  className="tone-step-btn"
                  onClick={() =>
                    setDraftBpm((v) => Math.min(MAX_EDIT_BPM, v + 5))
                  }
                >
                  +5
                </button>
              </div>
            </div>

            <div className="modal-footer">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setSongMetaModalOpen(false)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn-primary modal-done-btn"
                onClick={handleSaveSongMeta}
              >
                Salvar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 1: Extensible Practice Modes Menu */}
      {modeMenuOpen && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModeMenuOpen(false);
          }}
        >
          <div
            className="transpose-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Modos de treino"
          >
            <div className="modal-header">
              <div>
                <h3>Modos de Treino</h3>
                <p>{song.title}</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setModeMenuOpen(false)}
                aria-label="Fechar modos"
              >
                ✕
              </button>
            </div>

            <div className="mode-menu-list" role="radiogroup" aria-label="Escolher modo de treino">
              {PRACTICE_MODES.map((item) => {
                const isActive = mode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={isActive}
                    className={`mode-menu-card ${isActive ? 'active' : ''}`}
                    onClick={() => {
                      handleSwitchMode(item.id);
                      setModeMenuOpen(false);
                    }}
                  >
                    <span className="mode-menu-step">{item.step}</span>
                    <div className="mode-menu-copy">
                      <strong>{item.label}</strong>
                      <small>{item.description}</small>
                    </div>
                    {isActive && (
                      <span className="mode-menu-check" aria-hidden="true">
                        ✓
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: Unified Practice Settings Menu (Trecho + Oitava/Tom + Rigor/Visual/Ritmo) */}
      {settingsMenuOpen && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSettingsMenuOpen(false);
          }}
        >
          <div
            className="transpose-modal unified-settings-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Configurações do treino"
          >
            <div className="modal-header">
              <div>
                <h3>Ajustes do Treino</h3>
                <p>
                  {song.title} · <strong>{passageLabel}</strong>
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setSettingsMenuOpen(false)}
                aria-label="Fechar ajustes"
              >
                ✕
              </button>
            </div>

            {/* Unified Settings Tabs */}
            <div className="settings-modal-tabs" role="tablist" aria-label="Categorias de ajustes">
              <button
                type="button"
                role="tab"
                aria-selected={settingsTab === 'passage'}
                className={`settings-tab-btn ${settingsTab === 'passage' ? 'active' : ''}`}
                onClick={() => setSettingsTab('passage')}
              >
                Trecho
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={settingsTab === 'transpose'}
                className={`settings-tab-btn ${settingsTab === 'transpose' ? 'active' : ''}`}
                onClick={() => setSettingsTab('transpose')}
              >
                Oitava e Tom
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={settingsTab === 'rigor'}
                className={`settings-tab-btn ${settingsTab === 'rigor' ? 'active' : ''}`}
                onClick={() => setSettingsTab('rigor')}
              >
                Rigor &amp; Geral
              </button>
            </div>

            {/* TAB 1: TRECHO */}
            {settingsTab === 'passage' && (
              <div className="settings-tab-body">
                {mode !== 'listen-repeat' && (
                  <div
                    className="scope-unit-tabs"
                    role="tablist"
                    aria-label="Tipo de recorte do trecho"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={!isNoteScope}
                      className={`scope-unit-btn ${!isNoteScope ? 'active' : ''}`}
                      onClick={() => handleSelectScopeUnit('measures')}
                    >
                      Por Compassos
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={isNoteScope}
                      className={`scope-unit-btn ${isNoteScope ? 'active' : ''}`}
                      onClick={() => handleSelectScopeUnit('notes')}
                    >
                      Por Notas (2, 3, N…)
                    </button>
                  </div>
                )}

                {isNoteScope ? (
                  <>
                    <div className="modal-section">
                      <div className="modal-section-head">
                        <span>
                          {mode === 'listen-repeat'
                            ? 'Quantas notas ouvir e repetir'
                            : 'Quantidade de notas do trecho'}
                        </span>
                        <span className="modal-key-tag">
                          {activePassageNotes.length}{' '}
                          {activePassageNotes.length === 1 ? 'nota' : 'notas'}
                        </span>
                      </div>
                      <small className="modal-hint-text">
                        {mode === 'listen-repeat'
                          ? 'O app toca exatamente esta quantidade de notas e passa a vez para você cantar.'
                          : 'Perfeito para isolar a distância entre 2 ou 3 notas (intervalos) ou pequenas frases.'}
                      </small>

                      <div className="chunk-preset-grid">
                        {NOTE_COUNT_PRESETS.filter(
                          (n) => n <= Math.max(2, track.notes.length),
                        ).map((count) => (
                          <button
                            key={count}
                            type="button"
                            className={`octave-opt-btn ${noteWindow.count === count ? 'active' : ''}`}
                            onClick={() =>
                              applyNoteWindow(
                                { startIndex: noteWindow.startIndex, count },
                                false,
                                mode !== 'listen-repeat',
                              )
                            }
                          >
                            <strong>{count} notas</strong>
                          </button>
                        ))}
                      </div>

                      {track.notes.length > 2 && (
                        <div className="custom-span-stepper">
                          <span className="stepper-label">
                            Quantidade personalizada:
                          </span>
                          <div className="stepper-controls">
                            <button
                              type="button"
                              className="tone-step-btn"
                              disabled={noteWindow.count <= 2}
                              onClick={() =>
                                applyNoteWindow(
                                  {
                                    startIndex: noteWindow.startIndex,
                                    count: Math.max(2, noteWindow.count - 1),
                                  },
                                  false,
                                  mode !== 'listen-repeat',
                                )
                              }
                              aria-label="Diminuir quantidade de notas"
                            >
                              −
                            </button>
                            <span className="stepper-value">
                              {noteWindow.count} notas
                            </span>
                            <button
                              type="button"
                              className="tone-step-btn"
                              disabled={
                                noteWindow.count >=
                                Math.min(32, track.notes.length)
                              }
                              onClick={() =>
                                applyNoteWindow(
                                  {
                                    startIndex: noteWindow.startIndex,
                                    count: Math.min(
                                      Math.min(32, track.notes.length),
                                      noteWindow.count + 1,
                                    ),
                                  },
                                  false,
                                  mode !== 'listen-repeat',
                                )
                              }
                              aria-label="Aumentar quantidade de notas"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {noteWindowOptions.length > 1 && (() => {
                      const activeWinId = `notes-${noteWindow.startIndex}-${noteWindow.count}`;
                      const activeWinIdx = noteWindowOptions.findIndex(
                        (o) => o.id === activeWinId,
                      );
                      return (
                        <div className="modal-section">
                          <div className="modal-section-head">
                            <span>Escolher grupo de notas</span>
                            <span className="modal-key-tag">
                              {activeWinIdx >= 0
                                ? `${activeWinIdx + 1} / ${noteWindowOptions.length}`
                                : `${noteWindowOptions.length} grupos`}
                            </span>
                          </div>
                          <div className="block-select-bar">
                            <button
                              type="button"
                              className="tone-step-btn"
                              disabled={!canGoPrevPassage}
                              onClick={() => handleGoPrevPassage(true)}
                              aria-label="Grupo anterior de notas"
                            >
                              ‹
                            </button>
                            <select
                              aria-label="Escolher grupo de notas"
                              className="block-select-input"
                              value={activeWinIdx >= 0 ? activeWinId : ''}
                              onChange={(e) => {
                                const found = noteWindowOptions.find(
                                  (o) => o.id === e.target.value,
                                );
                                if (found) {
                                  setSettingsMenuOpen(false);
                                  applyNoteWindow(
                                    found.window,
                                    true,
                                    mode !== 'listen-repeat',
                                  );
                                }
                              }}
                            >
                              {activeWinIdx < 0 && (
                                <option value="" disabled>
                                  Personalizado ({passageLabel})
                                </option>
                              )}
                              {noteWindowOptions.map((opt, idx) => (
                                <option key={opt.id} value={opt.id}>
                                  Grupo {idx + 1} · {opt.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="tone-step-btn"
                              disabled={!canGoNextPassage}
                              onClick={() => handleGoNextPassage(true)}
                              aria-label="Próximo grupo de notas"
                            >
                              ›
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                    {track.notes.length > 1 && (
                      <div className="modal-section">
                        <div className="modal-section-head">
                          <span>Começar em uma nota específica</span>
                          <span className="modal-key-tag">{passageLabel}</span>
                        </div>
                        <div className="block-select-bar">
                          <button
                            type="button"
                            className="tone-step-btn"
                            disabled={noteWindow.startIndex <= 0}
                            onClick={() =>
                              applyNoteWindow(
                                {
                                  startIndex: Math.max(0, noteWindow.startIndex - 1),
                                  count: noteWindow.count,
                                },
                                false,
                                mode !== 'listen-repeat',
                              )
                            }
                            aria-label="Voltar 1 nota inicial"
                          >
                            ‹
                          </button>
                          <select
                            aria-label="Escolher nota inicial do trecho"
                            className="block-select-input"
                            value={noteWindow.startIndex}
                            onChange={(e) =>
                              applyNoteWindow(
                                {
                                  startIndex: Number(e.target.value),
                                  count: noteWindow.count,
                                },
                                false,
                                mode !== 'listen-repeat',
                              )
                            }
                          >
                            {track.notes.map((n) => {
                              const lbl = formatNoteSpelling(
                                n.step,
                                n.alter,
                                n.octave + octaveShift,
                                notation,
                              );
                              return (
                                <option key={n.index} value={n.index}>
                                  Nota {n.index + 1} · {lbl} (Comp. {n.measure})
                                </option>
                              );
                            })}
                          </select>
                          <button
                            type="button"
                            className="tone-step-btn"
                            disabled={noteWindow.startIndex >= track.notes.length - 1}
                            onClick={() =>
                              applyNoteWindow(
                                {
                                  startIndex: Math.min(
                                    track.notes.length - 1,
                                    noteWindow.startIndex + 1,
                                  ),
                                  count: noteWindow.count,
                                },
                                false,
                                mode !== 'listen-repeat',
                              )
                            }
                            aria-label="Avançar 1 nota inicial"
                          >
                            ›
                          </button>
                        </div>
                        <small className="modal-hint-text">
                          Dica: você também pode tocar em qualquer nota na partitura para começar o trecho nela.
                        </small>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="modal-section">
                      <div className="modal-section-head">
                        <span>Tamanho padrão do bloco</span>
                        <span className="modal-key-tag">
                          {chunkSize === 'all'
                            ? `${song.totalMeasures} comp.`
                            : `${currentSpan} ${currentSpan === 1 ? 'compasso' : 'compassos'}`}
                        </span>
                      </div>

                      <div className="chunk-preset-grid">
                        {availableChunkSizes.map((opt) => (
                          <button
                            key={String(opt.value)}
                            type="button"
                            className={`octave-opt-btn ${chunkSize === opt.value ? 'active' : ''}`}
                            onClick={() => handleSelectChunkSize(opt.value)}
                          >
                            <strong>{opt.label}</strong>
                          </button>
                        ))}
                      </div>

                      {song.totalMeasures > 2 && (
                        <div className="custom-span-stepper">
                          <span className="stepper-label">Tamanho personalizado:</span>
                          <div className="stepper-controls">
                            <button
                              type="button"
                              className="tone-step-btn"
                              disabled={currentSpan <= 1}
                              onClick={() =>
                                handleSelectChunkSize(Math.max(1, currentSpan - 1))
                              }
                              aria-label="Diminuir tamanho do bloco"
                            >
                              −
                            </button>
                            <span className="stepper-value">{currentSpan} comp.</span>
                            <button
                              type="button"
                              className="tone-step-btn"
                              disabled={currentSpan >= song.totalMeasures}
                              onClick={() =>
                                handleSelectChunkSize(
                                  Math.min(song.totalMeasures, currentSpan + 1),
                                )
                              }
                              aria-label="Aumentar tamanho do bloco"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {chunkSize !== 'all' && suggestedSections.length > 1 && (() => {
                      const baseKey = `${sectionRange.startMeasure}-${sectionRange.endMeasure}`;
                      const activeBlockIdx = suggestedSections.findIndex(
                        (s) => s.id === baseKey,
                      );
                      return (
                        <div className="modal-section">
                          <div className="modal-section-head">
                            <span>Escolher bloco</span>
                            <span className="modal-key-tag">
                              {activeBlockIdx >= 0
                                ? `${activeBlockIdx + 1} / ${suggestedSections.length}`
                                : `${suggestedSections.length} blocos`}
                            </span>
                          </div>
                          <div className="block-select-bar">
                            <button
                              type="button"
                              className="tone-step-btn"
                              disabled={activeBlockIdx <= 0}
                              onClick={() => {
                                if (activeBlockIdx > 0) {
                                  applySectionRange(
                                    suggestedSections[activeBlockIdx - 1].range,
                                    false,
                                    true,
                                  );
                                }
                              }}
                              aria-label="Bloco anterior"
                            >
                              ‹
                            </button>
                            <select
                              aria-label="Escolher bloco da música"
                              className="block-select-input"
                              value={activeBlockIdx >= 0 ? baseKey : ''}
                              onChange={(e) => {
                                const found = suggestedSections.find(
                                  (s) => s.id === e.target.value,
                                );
                                if (found) {
                                  setSettingsMenuOpen(false);
                                  applySectionRange(found.range, false, true);
                                }
                              }}
                            >
                              {activeBlockIdx < 0 && (
                                <option value="" disabled>
                                  Personalizado ({passageLabel})
                                </option>
                              )}
                              {suggestedSections.map((sec, idx) => {
                                const isMastered = masteredSet.has(sec.id);
                                return (
                                  <option key={sec.id} value={sec.id}>
                                    {isMastered ? '✓ ' : ''}
                                    Bloco {idx + 1} · {sec.label}
                                  </option>
                                );
                              })}
                            </select>
                            <button
                              type="button"
                              className="tone-step-btn"
                              disabled={
                                activeBlockIdx < 0 ||
                                activeBlockIdx >= suggestedSections.length - 1
                              }
                              onClick={() => {
                                if (
                                  activeBlockIdx >= 0 &&
                                  activeBlockIdx < suggestedSections.length - 1
                                ) {
                                  applySectionRange(
                                    suggestedSections[activeBlockIdx + 1].range,
                                    false,
                                    true,
                                  );
                                }
                              }}
                              aria-label="Próximo bloco"
                            >
                              ›
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                    <div className="modal-section">
                      <div className="modal-section-head">
                        <span>Intervalo manual de compassos</span>
                      </div>
                      <div className="modal-range-row">
                        <label className="modal-range-field">
                          <span>De</span>
                          <select
                            aria-label="Compasso inicial"
                            value={sectionRange.startMeasure}
                            onChange={(e) =>
                              applySectionRange(
                                {
                                  startMeasure: Number(e.target.value),
                                  endMeasure: Math.max(
                                    Number(e.target.value),
                                    sectionRange.endMeasure,
                                  ),
                                },
                                true,
                              )
                            }
                          >
                            {Array.from(
                              { length: song.totalMeasures },
                              (_, i) => i + 1,
                            ).map((m) => (
                              <option key={m} value={m}>
                                Compasso {m}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="modal-range-field">
                          <span>Até</span>
                          <select
                            aria-label="Compasso final"
                            value={sectionRange.endMeasure}
                            onChange={(e) =>
                              applySectionRange(
                                {
                                  startMeasure: Math.min(
                                    sectionRange.startMeasure,
                                    Number(e.target.value),
                                  ),
                                  endMeasure: Number(e.target.value),
                                },
                                true,
                              )
                            }
                          >
                            {Array.from(
                              { length: song.totalMeasures },
                              (_, i) => i + 1,
                            ).map((m) => (
                              <option key={m} value={m}>
                                Compasso {m}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      {!isWholeSongRange && maxExtraEndNotes > 0 && (
                        <div className="custom-span-stepper">
                          <div className="stepper-label-stack">
                            <span className="stepper-label">
                              Estender além do compasso {sectionRange.endMeasure}
                            </span>
                            <small className="modal-hint-text">
                              Ideal quando a frase termina na 1ª nota do compasso
                              seguinte
                            </small>
                          </div>
                          <div className="stepper-controls">
                            <button
                              type="button"
                              className="tone-step-btn"
                              disabled={extraEndNotes <= 0}
                              onClick={() =>
                                applySectionRange({
                                  ...sectionRange,
                                  extraEndNotes: Math.max(0, extraEndNotes - 1),
                                })
                              }
                              aria-label="Remover nota extra do final"
                            >
                              −
                            </button>
                            <span className="stepper-value">
                              +{extraEndNotes}{' '}
                              {extraEndNotes === 1 ? 'nota' : 'notas'}
                            </span>
                            <button
                              type="button"
                              className="tone-step-btn"
                              disabled={extraEndNotes >= maxExtraEndNotes}
                              onClick={() =>
                                applySectionRange({
                                  ...sectionRange,
                                  extraEndNotes: Math.min(
                                    maxExtraEndNotes,
                                    extraEndNotes + 1,
                                  ),
                                })
                              }
                              aria-label="Adicionar nota extra no final"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* TAB 2: OITAVA E TOM */}
            {settingsTab === 'transpose' && (
              <div className="settings-tab-body">
                <div className="modal-section">
                  <label className="onboarding-any-octave-toggle modal-any-octave">
                    <input
                      type="checkbox"
                      checked={anyOctave}
                      onChange={(e) => onChangeAnyOctave(e.target.checked)}
                    />
                    <div>
                      <strong>Oitava independente (qualquer oitava)</strong>
                      <small>
                        Aceita a nota certa em qualquer oitava, grave ou aguda.
                      </small>
                    </div>
                  </label>
                </div>

                <div className="modal-section">
                  <div className="modal-section-head">
                    <span>Oitava</span>
                    <span className="modal-key-tag">
                      {effectiveMinNote} – {effectiveMaxNote}
                    </span>
                  </div>

                  <div
                    className="octave-grid"
                    role="group"
                    aria-label="Escolher oitava"
                  >
                    {OCTAVE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={anyOctave}
                        className={`octave-opt-btn ${!anyOctave && octaveShift === opt.value ? 'active' : ''}`}
                        onClick={() => applyTranspose(opt.value, semitoneShift)}
                      >
                        <strong>{opt.label}</strong>
                        {opt.hint && <span>{opt.hint}</span>}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="modal-section">
                  <div className="modal-section-head">
                    <span>Ajuste de Tom (tons e meios-tons)</span>
                    <span className="modal-key-tag">{effectiveKeyName}</span>
                  </div>

                  <div className="tone-modal-bar">
                    <button
                      type="button"
                      className="tone-step-btn"
                      onClick={() =>
                        applyTranspose(octaveShift, semitoneShift - 2)
                      }
                    >
                      −1 tom
                    </button>
                    <button
                      type="button"
                      className="tone-step-btn half"
                      onClick={() =>
                        applyTranspose(octaveShift, semitoneShift - 1)
                      }
                    >
                      −½
                    </button>

                    <div
                      className={`tone-readout ${semitoneShift !== 0 ? 'shifted' : ''}`}
                    >
                      <strong>{formatSemitoneShift(semitoneShift)}</strong>
                    </div>

                    <button
                      type="button"
                      className="tone-step-btn half"
                      onClick={() =>
                        applyTranspose(octaveShift, semitoneShift + 1)
                      }
                    >
                      +½
                    </button>
                    <button
                      type="button"
                      className="tone-step-btn"
                      onClick={() =>
                        applyTranspose(octaveShift, semitoneShift + 2)
                      }
                    >
                      +1 tom
                    </button>
                  </div>
                </div>

                <div className="modal-inline-actions">
                  {track.notes[0] && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() =>
                        playReferenceNote(track.notes[0].midi + octaveShift * 12)
                      }
                    >
                      ♪ Testar tom
                    </button>
                  )}
                  {isTransposed && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => applyTranspose(defaultOctaveShift, 0)}
                    >
                      ↺ Padrão
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: RIGOR & GERAL */}
            {settingsTab === 'rigor' && (
              <div className="settings-tab-body">
                <div className="modal-section">
                  <div className="modal-section-head">
                    <span>Rigor da afinação</span>
                    <span className="modal-key-tag">
                      ±{errorMarginPercent}% ({describeMarginLevel(errorMarginPercent)})
                    </span>
                  </div>
                  <div className="rigor-preset-grid">
                    {MARGIN_PRESET_CARDS.map((p) => (
                      <button
                        key={p.value}
                        type="button"
                        className={`rigor-preset-card ${errorMarginPercent === p.value ? 'active' : ''}`}
                        onClick={() => onChangeErrorMargin(p.value)}
                      >
                        <div className="rigor-preset-top">
                          <strong>{p.label}</strong>
                          <span>{p.pct}</span>
                        </div>
                        <small>{p.desc}</small>
                      </button>
                    ))}
                  </div>

                  <div className="rigor-stepper-row">
                    <button
                      type="button"
                      className="tone-step-btn"
                      disabled={errorMarginPercent <= MIN_MARGIN_PERCENT}
                      onClick={() =>
                        onChangeErrorMargin(
                          Math.max(MIN_MARGIN_PERCENT, errorMarginPercent - 5),
                        )
                      }
                    >
                      −5%
                    </button>
                    <div className="margin-range-wrap">
                      <input
                        type="range"
                        min={MIN_MARGIN_PERCENT}
                        max={MAX_MARGIN_PERCENT}
                        step={5}
                        value={errorMarginPercent}
                        aria-label="Margem de erro em porcentagem"
                        className="margin-range-input"
                        onChange={(e) =>
                          onChangeErrorMargin(Number(e.target.value))
                        }
                      />
                    </div>
                    <button
                      type="button"
                      className="tone-step-btn"
                      disabled={errorMarginPercent >= MAX_MARGIN_PERCENT}
                      onClick={() =>
                        onChangeErrorMargin(
                          Math.min(MAX_MARGIN_PERCENT, errorMarginPercent + 5),
                        )
                      }
                    >
                      +5%
                    </button>
                  </div>
                </div>

                <div className="modal-section">
                  <div className="modal-section-head">
                    <span>Partitura e Ritmo</span>
                  </div>

                  <label className="onboarding-any-octave-toggle">
                    <input
                      type="checkbox"
                      checked={showNoteLabels}
                      onChange={(e) => setShowNoteLabels(e.target.checked)}
                    />
                    <div>
                      <strong>Mostrar nomes das notas na partitura</strong>
                      <small>
                        Exibe o nome de cada nota abaixo da pauta durante o
                        estudo.
                      </small>
                    </div>
                  </label>

                  <div className="custom-span-stepper">
                    <span className="stepper-label">
                      Andamento ({effectiveBpm} BPM):
                    </span>
                    <div className="speed-presets">
                      {SPEED_PRESETS.map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          className={`tol-btn ${speedPercent === pct ? 'active' : ''}`}
                          onClick={() => setSpeedPercent(pct)}
                        >
                          {pct}%
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="onboarding-any-octave-toggle">
                    <input
                      type="checkbox"
                      checked={metronomeEnabled}
                      onChange={(e) => setMetronomeEnabled(e.target.checked)}
                    />
                    <div>
                      <strong>Metrônomo no modo Ritmo</strong>
                      <small>
                        Toca o clique de marcação durante a contagem e execução.
                      </small>
                    </div>
                  </label>
                </div>
              </div>
            )}

            <div className="modal-footer">
              <button
                type="button"
                className="btn-primary modal-done-btn"
                onClick={() => setSettingsMenuOpen(false)}
              >
                Concluir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Sheet Music with Focus Opacity Hierarchy & On-Staff Live Pitch */}
      <div className="sheet-wrapper">
        <SheetMusicView
          song={displaySong}
          track={track}
          notation={notation}
          activeNoteIndex={editMode ? safeEditIndex : sheetActiveNoteIndex}
          noteStatuses={editMode ? {} : sheetNoteStatuses}
          noteBadges={editMode ? undefined : sheetNoteBadges}
          sectionRange={
            !editMode && !isNoteScope && !isWholeSongRange ? sectionRange : null
          }
          noteIndexRange={!editMode ? activeNoteIndexRange : null}
          liveMidiFloat={
            editMode
              ? null
              : anyOctave && liveMidiFloat !== null && activeMatch && activeScoreNote
                ? activeScoreNote.midi +
                  octaveShift * 12 +
                  activeMatch.semitonesOff
                : liveMidiFloat
          }
          liveDirection={editMode ? 'idle' : activeDirection}
          liveNoteLabel={editMode ? null : liveNoteLabel}
          liveDeviationPercent={editMode ? null : rawDevPct}
          errorMarginPercent={errorMarginPercent}
          holdProgress={editMode ? 0 : sheetHoldProgress}
          playheadBeat={
            !editMode && mode === 'rhythm' && rhythmState.phase === 'running'
              ? rhythmState.currentBeat
              : null
          }
          octaveShift={octaveShift}
          showNoteLabels={editMode ? true : showNoteLabels}
          editMode={editMode}
          passageCompleted={isSheetCompleted}
          completedLabel={sheetCompletedLabel}
          onNoteClick={handleNoteClick}
          onMeasureClick={!editMode && !isRhythmActive ? handleMeasureClick : undefined}
        />

        {/* Visual Count-In Overlay for Stage 3 */}
        {!editMode &&
          mode === 'rhythm' &&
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

      {/* Interactive Score Editor Panel (replaces Live Pitch HUD cleanly on 1 screen) */}
      {editMode && (
        <section className="score-editor-card" aria-label="Editor da partitura">
          {selectedEditNote ? (
            <>
              {/* Header: Selected note badge + prev/play/next */}
              <div className="editor-header-row">
                <div className="editor-note-summary">
                  <span className="editor-badge-pill">{selectedEditLabel}</span>
                  <span className="editor-meta-text">
                    Nota {safeEditIndex + 1}/{track.notes.length} · Comp.{' '}
                    {selectedEditNote.measure}
                  </span>
                </div>

                <div className="editor-nav-group">
                  <button
                    type="button"
                    className="editor-nav-btn"
                    disabled={safeEditIndex <= 0}
                    onClick={() => {
                      const prevIdx = Math.max(0, safeEditIndex - 1);
                      setEditNoteIndex(prevIdx);
                      const n = track.notes[prevIdx];
                      if (n) playReferenceNote(n.midi + octaveShift * 12);
                    }}
                    aria-label="Nota anterior"
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    className="editor-nav-btn"
                    onClick={() =>
                      playReferenceNote(selectedEditNote.midi + octaveShift * 12)
                    }
                    title="Ouvir nota selecionada"
                    aria-label="Ouvir nota selecionada"
                  >
                    ♪
                  </button>
                  <button
                    type="button"
                    className="editor-nav-btn"
                    disabled={safeEditIndex >= track.notes.length - 1}
                    onClick={() => {
                      const nextIdx = Math.min(
                        track.notes.length - 1,
                        safeEditIndex + 1,
                      );
                      setEditNoteIndex(nextIdx);
                      const n = track.notes[nextIdx];
                      if (n) playReferenceNote(n.midi + octaveShift * 12);
                    }}
                    aria-label="Próxima nota"
                  >
                    ›
                  </button>
                </div>
              </div>

              {/* Row 1: Pitch adjustments */}
              <div className="editor-pitch-grid" role="group" aria-label="Ajustar altura da nota">
                <button
                  type="button"
                  className="editor-pitch-btn"
                  onClick={() => handleEditPitch(-12)}
                >
                  −1 8ª
                </button>
                <button
                  type="button"
                  className="editor-pitch-btn primary-step"
                  onClick={() => handleEditPitch(-1)}
                >
                  −1 st
                </button>
                <button
                  type="button"
                  className="editor-pitch-btn primary-step"
                  onClick={() => handleEditPitch(1)}
                >
                  +1 st
                </button>
                <button
                  type="button"
                  className="editor-pitch-btn"
                  onClick={() => handleEditPitch(12)}
                >
                  +1 8ª
                </button>
              </div>

              {/* Row 2: Duration figures + Dotted toggle */}
              <div className="editor-duration-row" role="group" aria-label="Duração da nota">
                {DURATION_OPTIONS.map((opt) => (
                  <button
                    key={opt.type}
                    type="button"
                    title={opt.title}
                    className={`editor-dur-btn ${selectedEditNote.durationType === opt.type ? 'active' : ''}`}
                    onClick={() =>
                      handleEditDuration(opt.type, selectedEditNote.dotted)
                    }
                  >
                    <span className="editor-dur-sym" aria-hidden="true">
                      {opt.symbol}
                    </span>
                    <span className="editor-dur-short">{opt.short}</span>
                  </button>
                ))}
                <button
                  type="button"
                  title="Nota pontuada (+50% de duração)"
                  className={`editor-dur-btn dotted-btn ${selectedEditNote.dotted ? 'active' : ''}`}
                  onClick={() =>
                    handleEditDuration(
                      selectedEditNote.durationType,
                      !selectedEditNote.dotted,
                    )
                  }
                >
                  <span className="editor-dur-sym" aria-hidden="true">•</span>
                  <span className="editor-dur-short">Ponto</span>
                </button>
              </div>

              {/* Row 3: Lyric input */}
              <div className="editor-lyric-row">
                <label className="editor-lyric-label" htmlFor="note-lyric-input">
                  Letra:
                </label>
                <input
                  id="note-lyric-input"
                  type="text"
                  className="editor-lyric-input"
                  value={selectedEditNote.lyric ?? ''}
                  onChange={(e) => handleEditLyric(e.target.value)}
                  placeholder="Sílaba opcional..."
                />
              </div>

              {/* Row 4: Insert / Turn to Rest / Delete */}
              <div className="editor-actions-grid">
                <button
                  type="button"
                  className="editor-act-btn add"
                  onClick={handleInsertNote}
                >
                  + Inserir
                </button>
                <button
                  type="button"
                  className="editor-act-btn"
                  onClick={() => handleDeleteNote('rest')}
                  title="Remove a nota mantendo o espaço como pausa para não desalinhar os compassos"
                >
                  𝄽 Virar pausa
                </button>
                <button
                  type="button"
                  className="editor-act-btn danger"
                  onClick={() => handleDeleteNote('ripple')}
                  title="Remove a nota e puxa as próximas para trás"
                >
                  ✕ Apagar
                </button>
              </div>
            </>
          ) : (
            <div className="editor-empty-state">
              <p>Esta faixa está vazia.</p>
              <button
                type="button"
                className="btn-primary"
                onClick={handleInsertNote}
              >
                + Adicionar primeira nota
              </button>
            </div>
          )}
        </section>
      )}

      {/* Prominent Block Completion Card (replaces Live HUD immediately below sheet music!) */}
      {!editMode && (
        <>
      {isStage1Completed && (
        <section className="completion-card prominent" aria-live="polite">
          <div className="completion-top">
            <div className="completion-copy">
              <span className="completion-eyebrow">Trecho concluído</span>
              <h3>{passageLabel} finalizado!</h3>
              <p>
                {nbnState.notes.length} notas afinadas ·{' '}
                {nbnState.totalErrors === 0
                  ? 'nenhum erro'
                  : `${nbnState.totalErrors} ${nbnState.totalErrors === 1 ? 'ajuste' : 'ajustes'}`}{' '}
                · Repetição #{nbnReps}
              </p>
            </div>
            <div
              className={`score-badge ${
                nbnFirstTryPct >= 85
                  ? 'great'
                  : nbnFirstTryPct >= 60
                    ? 'good'
                    : 'needs-work'
              }`}
              title="Precisão de primeira tentativa"
            >
              {nbnFirstTryPct}%
            </div>
          </div>

          <div className="completion-actions-grid">
            <button
              type="button"
              className="btn-secondary completion-btn"
              onClick={() => handleRepeatNbn(true)}
            >
              ↺ Recomeçar trecho
            </button>
            {canGoNextPassage && nextPassageLabel ? (
              <button
                type="button"
                className="btn-primary completion-btn"
                onClick={() => handleGoNextPassage(true)}
              >
                Próximo ({nextPassageLabel}) →
              </button>
            ) : (
              <button
                type="button"
                className="btn-primary completion-btn"
                onClick={() => handleSwitchMode('section')}
              >
                Ir para Sequência →
              </button>
            )}
          </div>

          {!canGoNextPassage && !isWholeSongRange && (
            <button
              type="button"
              className="completion-link-btn"
              onClick={handleGoToFirstBlock}
            >
              ↺ Voltar ao início da música
            </button>
          )}
        </section>
      )}

      {isStage2Passed && (
        <section className="completion-card prominent" aria-live="polite">
          <div className="completion-top">
            <div className="completion-copy">
              <span className="completion-eyebrow">Sequência limpa</span>
              <h3>{passageLabel} dominado!</h3>
              <p>
                {secState.sectionNotes.length}/{secState.sectionNotes.length}{' '}
                notas seguidas sem erro · {secState.attempts}{' '}
                {secState.attempts === 1 ? 'tentativa' : 'tentativas'} ·
                Repetição #{secReps}
              </p>
            </div>
            <div className="score-badge great" aria-label="Trecho dominado">
              ✓
            </div>
          </div>

          <div className="completion-actions-grid">
            <button
              type="button"
              className="btn-secondary completion-btn"
              onClick={() => handleRestartSection(true)}
            >
              ↺ Recomeçar trecho
            </button>
            {canGoNextPassage && nextPassageLabel ? (
              <button
                type="button"
                className="btn-primary completion-btn"
                onClick={() => handleGoNextPassage(true)}
              >
                Próximo ({nextPassageLabel}) →
              </button>
            ) : (
              <button
                type="button"
                className="btn-primary completion-btn"
                onClick={() => handleSwitchMode('rhythm')}
              >
                Ir para Tempo &amp; Ritmo →
              </button>
            )}
          </div>

          {!canGoNextPassage && !isWholeSongRange && (
            <button
              type="button"
              className="completion-link-btn"
              onClick={handleGoToFirstBlock}
            >
              ↺ Voltar ao início da música
            </button>
          )}
        </section>
      )}

      {isListenRepeatCompleted && (
        <section className="completion-card prominent" aria-live="polite">
          <div className="completion-top">
            <div className="completion-copy">
              <span className="completion-eyebrow">Ouça e Cante concluído</span>
              <h3>{passageLabel} repetido!</h3>
              <p>
                {nbnState.notes.length}{' '}
                {nbnState.notes.length === 1 ? 'nota afinada' : 'notas afinadas'}{' '}
                ·{' '}
                {nbnState.totalErrors === 0
                  ? 'nenhum erro'
                  : `${nbnState.totalErrors} ${nbnState.totalErrors === 1 ? 'ajuste' : 'ajustes'}`}{' '}
                · Repetição #{lrReps}
              </p>
            </div>
            <div
              className={`score-badge ${
                nbnFirstTryPct >= 85
                  ? 'great'
                  : nbnFirstTryPct >= 60
                    ? 'good'
                    : 'needs-work'
              }`}
              title="Precisão de primeira tentativa"
            >
              {nbnFirstTryPct}%
            </div>
          </div>

          <div className="completion-actions-grid">
            <button
              type="button"
              className="btn-secondary completion-btn"
              onClick={() => {
                setLrReps((r) => r + 1);
                void startListenRepeatCycle(activePassageNotes, true);
              }}
            >
              ↺ Ouvir e repetir
            </button>
            {canGoNextPassage && nextPassageLabel ? (
              <button
                type="button"
                className="btn-primary completion-btn"
                onClick={() => handleGoNextPassage(true)}
              >
                Próximo ({nextPassageLabel}) →
              </button>
            ) : (
              <button
                type="button"
                className="btn-primary completion-btn"
                onClick={handleGoToFirstBlock}
              >
                ↺ Voltar ao início
              </button>
            )}
          </div>
        </section>
      )}

      {/* Redesigned Live Pitch HUD (Stage 1, Stage 2 & Stage 4 while practicing) */}
      {(mode === 'note-by-note' ||
        mode === 'section' ||
        mode === 'listen-repeat') &&
        !isBlockFinished && (
          <section
            className={`coach-card hud-card state-${coachTone}`}
            data-direction={activeDirection}
          >
            {/* 1-Line Quick Passage Nav + Auto-Loop Toggle */}
            <div className="hud-quick-bar">
              <div className="hud-passage-nav">
                <button
                  type="button"
                  className="hud-step-btn"
                  disabled={!canGoPrevPassage}
                  onClick={() => handleGoPrevPassage(true)}
                  title="Trecho anterior"
                  aria-label="Trecho anterior"
                >
                  ‹
                </button>
                <button
                  type="button"
                  className="hud-passage-trigger"
                  onClick={() => {
                    setSettingsTab('passage');
                    setSettingsMenuOpen(true);
                  }}
                  title={`Ajustar trecho (${nbnProgressPct}% concluído) — escolha por compassos ou 2/3/N notas`}
                >
                  <span aria-hidden="true">◫</span>
                  <span className="hud-passage-label">{passageLabel}</span>
                  <span className="hud-passage-progress">
                    {mode === 'section'
                      ? `${secState.currentStreak}/${secState.sectionNotes.length}${secReps > 1 ? ` · #${secReps}` : ''}`
                      : mode === 'listen-repeat'
                        ? `${Math.min(nbnState.currentIndex + 1, nbnState.notes.length)}/${nbnState.notes.length}${lrReps > 1 ? ` · #${lrReps}` : ''}`
                        : `${Math.min(nbnState.currentIndex + 1, nbnState.notes.length)}/${nbnState.notes.length}${nbnReps > 1 ? ` · #${nbnReps}` : ''}`}
                  </span>
                  <span className="topbar-caret" aria-hidden="true">▾</span>
                </button>
                <button
                  type="button"
                  className="hud-step-btn"
                  disabled={!canGoNextPassage}
                  onClick={() => handleGoNextPassage(true)}
                  title="Próximo trecho"
                  aria-label="Próximo trecho"
                >
                  ›
                </button>
              </div>

              <button
                type="button"
                className={`hud-loop-toggle ${autoLoop ? 'active' : ''}`}
                aria-pressed={autoLoop}
                onClick={handleToggleAutoLoop}
                title={
                  autoLoop
                    ? 'Repetição automática ativa: mostra o feedback ao final e reinicia'
                    : 'Ativar repetição automática com feedback ao final'
                }
              >
                <span aria-hidden="true">↻</span>
                <span>Repetir</span>
              </button>
            </div>

            {/* 1-Tap Note Count Strip when studying by Notes or in Ouça e Cante */}
            {isNoteScope && track.notes.length >= 2 && (
              <div
                className="lr-count-row"
                role="group"
                aria-label="Quantidade de notas do trecho"
              >
                <span className="lr-count-label">Notas:</span>
                <div className="lr-count-pills">
                  {NOTE_COUNT_PRESETS.filter(
                    (n) => n <= Math.max(2, track.notes.length),
                  ).map((count) => (
                    <button
                      key={count}
                      type="button"
                      className={`lr-count-pill ${noteWindow.count === count ? 'active' : ''}`}
                      onClick={() =>
                        applyNoteWindow(
                          { startIndex: noteWindow.startIndex, count },
                          mode === 'listen-repeat',
                          mode !== 'listen-repeat',
                        )
                      }
                    >
                      {count}
                    </button>
                  ))}
                </div>
                <div className="lr-count-step">
                  <button
                    type="button"
                    className="lr-step-btn"
                    disabled={noteWindow.count <= 2}
                    onClick={() =>
                      applyNoteWindow(
                        {
                          startIndex: noteWindow.startIndex,
                          count: Math.max(2, noteWindow.count - 1),
                        },
                        mode === 'listen-repeat',
                        mode !== 'listen-repeat',
                      )
                    }
                    aria-label="Diminuir 1 nota"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="lr-step-btn"
                    disabled={
                      noteWindow.count >= Math.min(32, track.notes.length)
                    }
                    onClick={() =>
                      applyNoteWindow(
                        {
                          startIndex: noteWindow.startIndex,
                          count: Math.min(
                            Math.min(32, track.notes.length),
                            noteWindow.count + 1,
                          ),
                        },
                        mode === 'listen-repeat',
                        mode !== 'listen-repeat',
                      )
                    }
                    aria-label="Aumentar 1 nota"
                  >
                    +
                  </button>
                </div>
              </div>
            )}

            {/* Inline Auto-Loop Feedback Banner */}
            {loopBanner && (
              <div
                className="loop-feedback-banner"
                role="status"
                aria-live="polite"
              >
                <div className="loop-feedback-copy">
                  <strong>{loopBanner.title}</strong>
                  <span>{loopBanner.detail}</span>
                </div>
                {loopBanner.scorePct !== undefined && (
                  <span className="loop-feedback-score">
                    {loopBanner.scorePct}%
                  </span>
                )}
              </div>
            )}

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

            {/* Side-by-Side Target vs. You Pitch Readout */}
            <div className="pitch-compare-grid">
              <div
                className={`pitch-box target-box ${isSheetCompleted ? 'completed' : ''}`}
              >
                <span className="pitch-box-label">
                  {isSheetCompleted
                    ? 'Concluído'
                    : mode === 'listen-repeat' && lrPhase === 'listening'
                      ? 'Tocando Agora'
                      : 'Nota Alvo'}
                </span>
                <strong className="pitch-box-note">
                  {isSheetCompleted ? '✓' : currentNoteLabel || '—'}
                </strong>
                <span className="pitch-box-sub">
                  {isSheetCompleted
                    ? mode === 'listen-repeat'
                      ? 'Ouvindo novamente...'
                      : 'Voltando ao início...'
                    : activeScoreNote?.lyric
                      ? `"${activeScoreNote.lyric}"`
                      : isNoteScope
                        ? 'Toque numa nota p/ mover'
                        : 'Toque na nota p/ ouvir'}
                </span>
              </div>

              <div className={`pitch-box you-box dir-${activeDirection}`}>
                <span className="pitch-box-label">Você está em</span>
                <strong className="pitch-box-note">
                  {liveNoteLabel ?? '—'}
                </strong>
                <span className="pitch-box-sub">{liveDistanceText}</span>
              </div>
            </div>

            {/* High-Contrast Visual Distance Meter */}
            <div className="hud-meter-block" aria-label="Distância até a nota alvo">
              <div className="hud-meter-labels">
                <span className={activeDirection === 'flat' ? 'lit-flat' : ''}>
                  ♭ Grave (suba)
                </span>
                <span className={activeDirection === 'in-tune' ? 'lit-tune' : ''}>
                  Alvo ±{errorMarginPercent}%
                </span>
                <span className={activeDirection === 'sharp' ? 'lit-sharp' : ''}>
                  (desça) Agudo ♯
                </span>
              </div>
              <div className="mini-meter-track hud-meter-track">
                <div
                  className="mini-meter-sweet"
                  style={{ width: `${sweetWidthPercent}%` }}
                />
                <div className="mini-meter-zero" />
                {rawDevPct !== null && (
                  <div
                    className={`mini-meter-dot hud-meter-dot dir-${activeDirection}`}
                    style={{ left: `${pointerPercent}%` }}
                  />
                )}
              </div>
            </div>

            <div className={`guidance-pill state-${coachTone}`}>{guidanceText}</div>

            {/* Ergonomic Secondary Controls with Clear Labels */}
            <div className="hud-controls-row">
              {mode === 'note-by-note' && (
                <button
                  type="button"
                  className="hud-ctrl-btn"
                  disabled={nbnState.currentIndex <= 0}
                  onClick={() => {
                    const prev = jumpNoteByNote(
                      nbnStateRef.current,
                      nbnStateRef.current.currentIndex - 1,
                    );
                    nbnStateRef.current = prev;
                    setNbnState(prev);
                  }}
                >
                  ← Anterior
                </button>
              )}

              {activeScoreNote && (
                <button
                  type="button"
                  className="hud-ctrl-btn"
                  disabled={mode === 'listen-repeat' && lrPhase === 'listening'}
                  onClick={() =>
                    playReferenceNote(activeScoreNote.midi + octaveShift * 12)
                  }
                >
                  ♪ Ouvir nota
                </button>
              )}

              {mode === 'note-by-note' && (
                <button
                  type="button"
                  className="hud-ctrl-btn"
                  disabled={nbnState.currentIndex >= nbnState.notes.length - 1}
                  onClick={() => {
                    const next = jumpNoteByNote(
                      nbnStateRef.current,
                      nbnStateRef.current.currentIndex + 1,
                    );
                    nbnStateRef.current = next;
                    setNbnState(next);
                  }}
                >
                  Próxima →
                </button>
              )}

              <button
                type="button"
                className="hud-ctrl-btn"
                onClick={() => {
                  if (mode === 'section') {
                    handleRestartSection();
                  } else if (mode === 'listen-repeat') {
                    void startListenRepeatCycle(activePassageNotes, false);
                  } else {
                    handleRepeatNbn(false);
                  }
                }}
              >
                {mode === 'listen-repeat' ? '↺ Ouvir de novo' : '↺ Reiniciar'}
              </button>
            </div>
          </section>
        )}

      {/* Stage 3 Live Rhythm HUD */}
      {mode === 'rhythm' && rhythmState.phase !== 'finished' && (
        <section className="coach-card hud-card">
          <div className="hud-quick-bar">
            <div className="hud-passage-nav">
              <button
                type="button"
                className="hud-step-btn"
                disabled={isRhythmActive || !canGoPrevPassage}
                onClick={() => handleGoPrevPassage(true)}
                title="Trecho anterior"
                aria-label="Trecho anterior"
              >
                ‹
              </button>
              <button
                type="button"
                className="hud-passage-trigger"
                disabled={isRhythmActive}
                onClick={() => {
                  setSettingsTab('passage');
                  setSettingsMenuOpen(true);
                }}
                title="Alterar trecho"
              >
                <span aria-hidden="true">◫</span>
                <span className="hud-passage-label">{passageLabel}</span>
                <span className="hud-passage-progress">
                  {rhythmState.phase === 'running'
                    ? `Comp. ${activeScoreNote?.measure ?? 1}`
                    : rhythmState.phase === 'count-in'
                      ? 'Contagem...'
                      : `${effectiveBpm} BPM`}
                </span>
                <span className="topbar-caret" aria-hidden="true">▾</span>
              </button>
              <button
                type="button"
                className="hud-step-btn"
                disabled={isRhythmActive || !canGoNextPassage}
                onClick={() => handleGoNextPassage(true)}
                title="Próximo trecho"
                aria-label="Próximo trecho"
              >
                ›
              </button>
            </div>
          </div>

          <div className="pitch-compare-grid">
            <div className="pitch-box target-box">
              <span className="pitch-box-label">Nota Alvo</span>
              <strong className="pitch-box-note">
                {currentNoteLabel || '—'}
              </strong>
              <span className="pitch-box-sub">
                {activeScoreNote?.lyric ? `"${activeScoreNote.lyric}"` : `${effectiveBpm} BPM`}
              </span>
            </div>

            <div className={`pitch-box you-box dir-${activeDirection}`}>
              <span className="pitch-box-label">Você está em</span>
              <strong className="pitch-box-note">
                {liveNoteLabel ?? '—'}
              </strong>
              <span className="pitch-box-sub">{liveDistanceText}</span>
            </div>
          </div>

          <div className="hud-meter-block" aria-label="Distância até a nota alvo">
            <div className="hud-meter-labels">
              <span className={activeDirection === 'flat' ? 'lit-flat' : ''}>
                ♭ Grave (suba)
              </span>
              <span className={activeDirection === 'in-tune' ? 'lit-tune' : ''}>
                Alvo ±{errorMarginPercent}%
              </span>
              <span className={activeDirection === 'sharp' ? 'lit-sharp' : ''}>
                (desça) Agudo ♯
              </span>
            </div>
            <div className="mini-meter-track hud-meter-track">
              <div
                className="mini-meter-sweet"
                style={{ width: `${sweetWidthPercent}%` }}
              />
              <div className="mini-meter-zero" />
              {rawDevPct !== null && (
                <div
                  className={`mini-meter-dot hud-meter-dot dir-${activeDirection}`}
                  style={{ left: `${pointerPercent}%` }}
                />
              )}
            </div>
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
                <h3>Resultado · {passageLabel}</h3>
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

            <div className="completion-actions-grid">
              <button
                type="button"
                className="btn-secondary completion-btn"
                onClick={() => void handleStartRhythm()}
              >
                ↺ Recomeçar trecho
              </button>
              {canGoNextPassage && nextPassageLabel && (
                <button
                  type="button"
                  className="btn-primary completion-btn"
                  onClick={() => handleGoNextPassage(true)}
                >
                  Próximo ({nextPassageLabel}) →
                </button>
              )}
            </div>
          </section>
        )}
        </>
      )}

      {!editMode && micError && (
        <div className="error-banner" role="alert">
          {micError.message}
        </div>
      )}

      {/* Primary Action Row */}
      {editMode ? (
        <div className="practice-action-row">
          <button
            type="button"
            className={`btn-secondary ${isPlayingPreview ? 'playing' : ''}`}
            disabled={track.notes.length === 0}
            onClick={handleToggleEditPreview}
          >
            {isPlayingPreview ? '■ Parar áudio' : '▶ Ouvir daqui'}
          </button>

          <button
            type="button"
            className="btn-primary"
            onClick={handleExitEditMode}
          >
            ✓ Concluir Edição
          </button>
        </div>
      ) : mode === 'listen-repeat' ? (
        <div className="practice-action-row">
          <button
            type="button"
            className={`btn-secondary ${lrPhase === 'listening' ? 'playing' : ''}`}
            disabled={activePassageNotes.length === 0}
            onClick={() => {
              if (lrPhase === 'listening') {
                handleStopListenRepeat();
              } else {
                void startListenRepeatCycle(activePassageNotes, false);
              }
            }}
          >
            {lrPhase === 'listening' ? '■ Parar áudio' : '♪ Ouvir frase'}
          </button>

          {lrPhase === 'idle' || lrPhase === 'completed' ? (
            <button
              type="button"
              className="btn-primary"
              disabled={activePassageNotes.length === 0}
              onClick={() => void startListenRepeatCycle(activePassageNotes, true)}
            >
              ▶ Iniciar Ouça e Cante
            </button>
          ) : lrPhase === 'listening' ? (
            <button type="button" className="btn-primary mic-active" disabled>
              ♪ Ouvindo ({activePassageNotes.length}{' '}
              {activePassageNotes.length === 1 ? 'nota' : 'notas'})...
            </button>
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
      ) : (
        <div className="practice-action-row">
          <button
            type="button"
            className={`btn-secondary ${isPlayingPreview ? 'playing' : ''}`}
            disabled={isRhythmActive}
            onClick={handleTogglePreview}
          >
            {isPlayingPreview
              ? '■ Parar áudio'
              : isWholeSongRange
                ? '▶ Ouvir melodia'
                : '▶ Ouvir trecho'}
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
                  : '▶ Iniciar Validação'}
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
      )}
    </div>
  );
}
