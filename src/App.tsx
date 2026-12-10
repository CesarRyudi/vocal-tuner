import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  INPUT_PROFILES,
  MAX_MARGIN_PERCENT,
  MIN_MARGIN_PERCENT,
  type InputProfile,
} from './audio/inputProfiles';
import type { NotationMode } from './audio/noteMath';
import type { SmoothingPreset } from './audio/pitchSmoother';
import { sharedSynth } from './audio/synthEngine';
import { type AudioFrame, useVocalTuner } from './audio/useVocalTuner';
import { type AppSection, SectionNav } from './components/SectionNav';
import { TopBar } from './components/TopBar';
import {
  loadRepertoire,
  mergeSongProgress,
  saveRepertoire,
} from './music/repertoireStore';
import type { Song, SongProgress, SongTransposition } from './music/types';
import { RepertoireSection } from './sections/RepertoireSection';
import { PracticeSection } from './sections/PracticeSection';
import { TunerSection } from './sections/TunerSection';

const STORAGE_KEY = 'vocal-tuner-prefs-v1';

interface StoredPrefs {
  notation: NotationMode;
  smoothing: SmoothingPreset;
  a4Hz: number;
  inputProfile: InputProfile;
  errorMarginPercent: number;
}

function loadPrefs(): StoredPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        notation: 'letter',
        smoothing: 'normal',
        a4Hz: 440,
        inputProfile: 'voice',
        errorMarginPercent: INPUT_PROFILES.voice.defaultMarginPercent,
      };
    }
    const parsed = JSON.parse(raw) as Partial<StoredPrefs>;
    const inputProfile: InputProfile =
      parsed.inputProfile === 'instrument' ? 'instrument' : 'voice';
    return {
      notation: parsed.notation === 'solfege' ? 'solfege' : 'letter',
      smoothing: parsed.smoothing === 'smooth' ? 'smooth' : 'normal',
      inputProfile,
      a4Hz:
        typeof parsed.a4Hz === 'number' &&
        parsed.a4Hz >= 430 &&
        parsed.a4Hz <= 450
          ? Math.round(parsed.a4Hz)
          : 440,
      errorMarginPercent:
        typeof parsed.errorMarginPercent === 'number' &&
        parsed.errorMarginPercent >= MIN_MARGIN_PERCENT &&
        parsed.errorMarginPercent <= MAX_MARGIN_PERCENT
          ? Math.round(parsed.errorMarginPercent)
          : INPUT_PROFILES[inputProfile].defaultMarginPercent,
    };
  } catch {
    return {
      notation: 'letter',
      smoothing: 'normal',
      a4Hz: 440,
      inputProfile: 'voice',
      errorMarginPercent: INPUT_PROFILES.voice.defaultMarginPercent,
    };
  }
}

function sectionFromHash(): AppSection {
  if (typeof window === 'undefined') return 'tuner';
  const hash = window.location.hash.replace(/^#\/?/, '').toLowerCase();
  if (hash === 'repertorio' || hash === 'repertoire') return 'repertoire';
  if (hash === 'treino' || hash === 'practice') return 'practice';
  return 'tuner';
}

function hashForSection(section: AppSection): string {
  if (section === 'repertoire') return '#repertorio';
  if (section === 'practice') return '#treino';
  return '';
}

export function App() {
  const [prefs, setPrefs] = useState<StoredPrefs>(loadPrefs);
  const [activeSection, setActiveSection] = useState<AppSection>(sectionFromHash);
  const [repertoire, setRepertoire] = useState(() => loadRepertoire());
  const frameListenerRef = useRef<((frame: AudioFrame) => void) | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage quota / private mode issues
    }
  }, [prefs]);

  useEffect(() => {
    saveRepertoire(repertoire.songs, repertoire.activeSongId);
  }, [repertoire]);

  useEffect(() => {
    const onHashChange = () => setActiveSection(sectionFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = useCallback((section: AppSection) => {
    sharedSynth.stopAll();
    setActiveSection(section);
    const nextHash = hashForSection(section);
    if (window.location.hash !== nextHash) {
      if (nextHash) {
        window.history.replaceState(null, '', nextHash);
      } else {
        window.history.replaceState(
          null,
          '',
          window.location.pathname + window.location.search,
        );
      }
    }
  }, []);

  const handleImportSong = useCallback((song: Song) => {
    setRepertoire((prev) => ({
      songs: [song, ...prev.songs],
      activeSongId: song.id,
    }));
  }, []);

  const handleSelectTrack = useCallback((songId: string, trackId: string) => {
    setRepertoire((prev) => ({
      ...prev,
      songs: prev.songs.map((s) =>
        s.id === songId ? { ...s, activeTrackId: trackId } : s,
      ),
    }));
  }, []);

  const handleDeleteSong = useCallback((songId: string) => {
    setRepertoire((prev) => {
      const remaining = prev.songs.filter((s) => s.id !== songId);
      const nextActive =
        prev.activeSongId === songId && remaining.length > 0
          ? remaining[0].id
          : prev.activeSongId;
      return { songs: remaining, activeSongId: nextActive };
    });
  }, []);

  const handlePracticeSong = useCallback(
    (songId: string) => {
      setRepertoire((prev) => ({ ...prev, activeSongId: songId }));
      navigate('practice');
    },
    [navigate],
  );

  const handleUpdateProgress = useCallback(
    (songId: string, patch: Partial<SongProgress>) => {
      setRepertoire((prev) => ({
        ...prev,
        songs: prev.songs.map((s) =>
          s.id === songId
            ? { ...s, progress: mergeSongProgress(s.progress, patch) }
            : s,
        ),
      }));
    },
    [],
  );

  const handleUpdateTranspose = useCallback(
    (songId: string, transpose: SongTransposition) => {
      setRepertoire((prev) => ({
        ...prev,
        songs: prev.songs.map((s) =>
          s.id === songId ? { ...s, transpose } : s,
        ),
      }));
    },
    [],
  );
  const handleRegisterFrameListener = useCallback(
    (fn: ((frame: AudioFrame) => void) | null) => {
      frameListenerRef.current = fn;
    },
    [],
  );

  const activeSong = useMemo(
    () =>
      repertoire.songs.find((s) => s.id === repertoire.activeSongId) ??
      repertoire.songs[0],
    [repertoire],
  );

  const effectiveSmoothing: SmoothingPreset =
    prefs.inputProfile === 'instrument'
      ? INPUT_PROFILES.instrument.defaultSmoothing
      : prefs.smoothing;

  const handleAudioFrame = useCallback((frame: AudioFrame) => {
    frameListenerRef.current?.(frame);
  }, []);

  const { status, error, signalState, pitchInfo, inputLevel, start, toggle } =
    useVocalTuner({
      a4Hz: prefs.a4Hz,
      smoothing: effectiveSmoothing,
      inputProfile: prefs.inputProfile,
      onFrame: handleAudioFrame,
    });

  const isListening = status === 'listening';
  const isActive = pitchInfo !== null && signalState === 'active';
  const activeZone =
    activeSection === 'tuner' && isActive ? pitchInfo.zone : 'idle';
  const activeDirection =
    activeSection === 'tuner' && isActive ? pitchInfo.direction : 'idle';

  return (
    <div
      className={`tuner-shell section-${activeSection}`}
      data-zone={activeZone}
      data-direction={activeDirection}
    >
      <div className="tuner-ambient" aria-hidden="true" />

      <TopBar
        isListening={isListening}
        inputProfile={prefs.inputProfile}
        onToggleInputProfile={() =>
          setPrefs((prev) => ({
            ...prev,
            inputProfile: prev.inputProfile === 'voice' ? 'instrument' : 'voice',
          }))
        }
        notation={prefs.notation}
        onToggleNotation={() =>
          setPrefs((prev) => ({
            ...prev,
            notation: prev.notation === 'letter' ? 'solfege' : 'letter',
          }))
        }
        smoothing={prefs.smoothing}
        onToggleSmoothing={() =>
          setPrefs((prev) => ({
            ...prev,
            smoothing: prev.smoothing === 'normal' ? 'smooth' : 'normal',
          }))
        }
        a4Hz={prefs.a4Hz}
        onChangeA4={(a4Hz) => setPrefs((prev) => ({ ...prev, a4Hz }))}
      />

      <div className="section-body">
        {activeSection === 'tuner' && (
          <TunerSection
            status={status}
            error={error}
            signalState={signalState}
            pitchInfo={pitchInfo}
            inputLevel={inputLevel}
            notation={prefs.notation}
            onToggleMic={toggle}
          />
        )}

        {activeSection === 'repertoire' && (
          <RepertoireSection
            songs={repertoire.songs}
            activeSongId={repertoire.activeSongId}
            notation={prefs.notation}
            a4Hz={prefs.a4Hz}
            onImportSong={handleImportSong}
            onSelectTrack={handleSelectTrack}
            onDeleteSong={handleDeleteSong}
            onPracticeSong={handlePracticeSong}
          />
        )}

        {activeSection === 'practice' && activeSong && (
          <PracticeSection
            songs={repertoire.songs}
            song={activeSong}
            notation={prefs.notation}
            a4Hz={prefs.a4Hz}
            inputProfile={prefs.inputProfile}
            errorMarginPercent={prefs.errorMarginPercent}
            onChangeErrorMargin={(margin) =>
              setPrefs((prev) => ({
                ...prev,
                errorMarginPercent: Math.max(
                  MIN_MARGIN_PERCENT,
                  Math.min(MAX_MARGIN_PERCENT, Math.round(margin)),
                ),
              }))
            }
            micStatus={status}
            micError={error}
            signalState={signalState}
            pitchInfo={pitchInfo}
            onStartMic={start}
            onToggleMic={toggle}
            onSelectSong={(id) =>
              setRepertoire((prev) => ({ ...prev, activeSongId: id }))
            }
            onRegisterFrameListener={handleRegisterFrameListener}
            onUpdateProgress={handleUpdateProgress}
            onUpdateTranspose={handleUpdateTranspose}
            onGoToRepertoire={() => navigate('repertoire')}
          />
        )}
      </div>

      <SectionNav
        activeSection={activeSection}
        onSelect={navigate}
        songCount={repertoire.songs.filter((s) => s.sourceFormat !== 'builtin').length}
        hasActiveSong={Boolean(activeSong)}
      />
    </div>
  );
}

export default App;
