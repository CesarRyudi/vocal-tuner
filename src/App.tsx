import { useCallback, useEffect, useRef, useState } from 'react';
import { INPUT_PROFILES, type InputProfile } from './audio/inputProfiles';
import type { NotationMode } from './audio/noteMath';
import type { SmoothingPreset } from './audio/pitchSmoother';
import { sharedSynth } from './audio/synthEngine';
import { type AudioFrame, useVocalTuner } from './audio/useVocalTuner';
import { type AppSection, SectionNav } from './components/SectionNav';
import { TopBar } from './components/TopBar';
import { TunerSection } from './sections/TunerSection';

const STORAGE_KEY = 'vocal-tuner-prefs-v1';

interface StoredPrefs {
  notation: NotationMode;
  smoothing: SmoothingPreset;
  a4Hz: number;
  inputProfile: InputProfile;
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
      };
    }
    const parsed = JSON.parse(raw) as Partial<StoredPrefs>;
    return {
      notation: parsed.notation === 'solfege' ? 'solfege' : 'letter',
      smoothing: parsed.smoothing === 'smooth' ? 'smooth' : 'normal',
      inputProfile: parsed.inputProfile === 'instrument' ? 'instrument' : 'voice',
      a4Hz:
        typeof parsed.a4Hz === 'number' &&
        parsed.a4Hz >= 430 &&
        parsed.a4Hz <= 450
          ? Math.round(parsed.a4Hz)
          : 440,
    };
  } catch {
    return {
      notation: 'letter',
      smoothing: 'normal',
      a4Hz: 440,
      inputProfile: 'voice',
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
  const frameListenerRef = useRef<((frame: AudioFrame) => void) | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage quota / private mode issues
    }
  }, [prefs]);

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

  const effectiveSmoothing: SmoothingPreset =
    prefs.inputProfile === 'instrument'
      ? INPUT_PROFILES.instrument.defaultSmoothing
      : prefs.smoothing;

  const handleAudioFrame = useCallback((frame: AudioFrame) => {
    frameListenerRef.current?.(frame);
  }, []);

  const { status, error, signalState, pitchInfo, inputLevel, toggle } =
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
          <section className="section-placeholder-card">
            <h2>Repertório Próprio</h2>
            <p>
              Importação de arquivos MIDI e MusicXML está sendo ativada nesta
              seção.
            </p>
          </section>
        )}

        {activeSection === 'practice' && (
          <section className="section-placeholder-card">
            <h2>Estúdio de Treino</h2>
            <p>
              Partitura com foco visual e treino em 3 etapas (Nota por Nota,
              Trechos e Ritmo) disponíveis em breve.
            </p>
          </section>
        )}
      </div>

      <SectionNav activeSection={activeSection} onSelect={navigate} />
    </div>
  );
}

export default App;
