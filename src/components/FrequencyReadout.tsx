import type { PitchInfo } from '../audio/noteMath';

interface FrequencyReadoutProps {
  pitchInfo: PitchInfo | null;
  inputLevel: number;
  isListening: boolean;
}

export function FrequencyReadout({
  pitchInfo,
  inputLevel,
  isListening,
}: FrequencyReadoutProps) {
  const hasPitch = pitchInfo !== null;
  const clampedLevel = isListening
    ? Math.max(0.02, Math.min(1, inputLevel))
    : 0;

  return (
    <section className="telemetry-card" aria-label="Frequência e nível do sinal">
      <div className="freq-row">
        <div className="freq-block">
          <span className="freq-label">Frequência</span>
          <span className={`freq-value ${hasPitch ? '' : 'muted'}`}>
            {hasPitch ? `${pitchInfo.frequency.toFixed(1)} Hz` : '---.- Hz'}
          </span>
        </div>

        <div className="freq-block right">
          <span className="freq-label">Alvo da nota</span>
          <span className="freq-target">
            {hasPitch ? `${pitchInfo.targetFrequency.toFixed(1)} Hz` : '---.- Hz'}
          </span>
        </div>
      </div>

      <div className="meter-row">
        <span className="meter-label">Captação</span>
        <div className="meter-track" aria-hidden="true">
          <div
            className="meter-fill"
            style={{ transform: `scaleX(${clampedLevel})` }}
          />
        </div>
      </div>
    </section>
  );
}
