import { useEffect, useState } from 'react';
import type { NotationMode } from './audio/noteMath';
import type { SmoothingPreset } from './audio/pitchSmoother';
import { useVocalTuner } from './audio/useVocalTuner';
import { ChromaticRibbon } from './components/ChromaticRibbon';
import { FrequencyReadout } from './components/FrequencyReadout';
import { MicControls } from './components/MicControls';
import { NoteDisplay } from './components/NoteDisplay';
import { TopBar } from './components/TopBar';
import { TuningMeter } from './components/TuningMeter';

const STORAGE_KEY = 'vocal-tuner-prefs-v1';

interface StoredPrefs {
  notation: NotationMode;
  smoothing: SmoothingPreset;
  a4Hz: number;
}

function loadPrefs(): StoredPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { notation: 'letter', smoothing: 'normal', a4Hz: 440 };
    const parsed = JSON.parse(raw) as Partial<StoredPrefs>;
    return {
      notation: parsed.notation === 'solfege' ? 'solfege' : 'letter',
      smoothing: parsed.smoothing === 'smooth' ? 'smooth' : 'normal',
      a4Hz:
        typeof parsed.a4Hz === 'number' &&
        parsed.a4Hz >= 430 &&
        parsed.a4Hz <= 450
          ? Math.round(parsed.a4Hz)
          : 440,
    };
  } catch {
    return { notation: 'letter', smoothing: 'normal', a4Hz: 440 };
  }
}

export function App() {
  const [prefs, setPrefs] = useState<StoredPrefs>(loadPrefs);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage quota / private mode issues
    }
  }, [prefs]);

  const { status, error, signalState, pitchInfo, inputLevel, toggle } =
    useVocalTuner({
      a4Hz: prefs.a4Hz,
      smoothing: prefs.smoothing,
    });

  const isListening = status === 'listening';
  const isActive = pitchInfo !== null && signalState === 'active';
  const activeZone = isActive ? pitchInfo.zone : 'idle';
  const activeDirection = isActive ? pitchInfo.direction : 'idle';

  return (
    <div
      className="tuner-shell"
      data-zone={activeZone}
      data-direction={activeDirection}
    >
      <div className="tuner-ambient" aria-hidden="true" />

      <TopBar
        isListening={isListening}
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

      <main className="tuner-stage">
        <NoteDisplay
          pitchInfo={pitchInfo}
          signalState={signalState}
          isListening={isListening}
          notation={prefs.notation}
        />

        <TuningMeter
          pitchInfo={pitchInfo}
          notation={prefs.notation}
          isHolding={signalState === 'holding'}
        />

        <ChromaticRibbon pitchInfo={pitchInfo} notation={prefs.notation} />

        <FrequencyReadout
          pitchInfo={pitchInfo}
          inputLevel={inputLevel}
          isListening={isListening}
        />
      </main>

      <MicControls status={status} error={error} onToggle={toggle} />
    </div>
  );
}

export default App;
