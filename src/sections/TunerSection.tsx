import type { NotationMode, PitchInfo } from '../audio/noteMath';
import type { SignalState } from '../audio/pitchSmoother';
import type { TunerError, TunerStatus } from '../audio/useVocalTuner';
import { ChromaticRibbon } from '../components/ChromaticRibbon';
import { FrequencyReadout } from '../components/FrequencyReadout';
import { MicControls } from '../components/MicControls';
import { NoteDisplay } from '../components/NoteDisplay';
import { TuningMeter } from '../components/TuningMeter';

interface TunerSectionProps {
  status: TunerStatus;
  error: TunerError | null;
  signalState: SignalState;
  pitchInfo: PitchInfo | null;
  inputLevel: number;
  notation: NotationMode;
  onToggleMic: () => void;
}

export function TunerSection({
  status,
  error,
  signalState,
  pitchInfo,
  inputLevel,
  notation,
  onToggleMic,
}: TunerSectionProps) {
  const isListening = status === 'listening';

  return (
    <div className="tuner-view">
      <main className="tuner-stage">
        <NoteDisplay
          pitchInfo={pitchInfo}
          signalState={signalState}
          isListening={isListening}
          notation={notation}
        />

        <TuningMeter
          pitchInfo={pitchInfo}
          notation={notation}
          isHolding={signalState === 'holding'}
        />

        <ChromaticRibbon pitchInfo={pitchInfo} notation={notation} />

        <FrequencyReadout
          pitchInfo={pitchInfo}
          inputLevel={inputLevel}
          isListening={isListening}
        />
      </main>

      <MicControls status={status} error={error} onToggle={onToggleMic} />
    </div>
  );
}
