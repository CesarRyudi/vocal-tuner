import {
  formatMidiNote,
  IN_TUNE_THRESHOLD_CENTS,
  type NotationMode,
  type PitchInfo,
} from '../audio/noteMath';

interface TuningMeterProps {
  pitchInfo: PitchInfo | null;
  notation: NotationMode;
  isHolding: boolean;
}

const TICKS = [-50, -40, -30, -25, -20, -10, 0, 10, 20, 25, 30, 40, 50];
const MAJOR_TICKS = new Set([-50, -25, 0, 25, 50]);

export function TuningMeter({
  pitchInfo,
  notation,
  isHolding,
}: TuningMeterProps) {
  const hasPitch = pitchInfo !== null;
  const cents = hasPitch ? Math.max(-50, Math.min(50, pitchInfo.cents)) : 0;
  const direction = hasPitch ? pitchInfo.direction : 'idle';
  const targetLabel = hasPitch
    ? formatMidiNote(pitchInfo.midi, notation).full
    : 'Alvo';

  // Position of the voice/instrument along the -100%..+100% half-semitone track
  const pointerPercent = 50 + cents;
  const fillLeftPercent = cents < 0 ? pointerPercent : 50;
  const fillWidthPercent = Math.abs(cents);
  const sweetSpotWidthPercent = IN_TUNE_THRESHOLD_CENTS * 2;

  return (
    <section
      className={`meter-card ${isHolding ? 'holding' : ''}`}
      data-direction={direction}
      aria-label="Medidor de desvio da nota em porcentagem"
    >
      <div className="meter-header">
        <span className={`meter-side flat ${direction === 'flat' ? 'active' : ''}`}>
          ♭ Abaixo
        </span>

        <span className={`meter-center-label ${direction === 'in-tune' ? 'active' : ''}`}>
          {targetLabel}
        </span>

        <span className={`meter-side sharp ${direction === 'sharp' ? 'active' : ''}`}>
          Acima ♯
        </span>
      </div>

      <div className="precision-bar">
        <div
          className={`precision-sweetspot ${direction === 'in-tune' ? 'locked' : ''}`}
          style={{ width: `${sweetSpotWidthPercent}%` }}
          aria-hidden="true"
        />

        <div className="precision-ticks" aria-hidden="true">
          {TICKS.map((val) => (
            <span
              key={val}
              className={`precision-tick ${val === 0 ? 'zero' : MAJOR_TICKS.has(val) ? 'major' : 'minor'}`}
              style={{ left: `${50 + val}%` }}
            />
          ))}
        </div>

        {hasPitch && (
          <div
            className="precision-fill"
            style={{
              left: `${fillLeftPercent}%`,
              width: `${fillWidthPercent}%`,
            }}
            aria-hidden="true"
          />
        )}

        <div className="precision-zero-line" aria-hidden="true" />

        <div
          className={`precision-puck ${hasPitch ? 'visible' : ''}`}
          style={{ left: `${pointerPercent}%` }}
          aria-hidden="true"
        />
      </div>

      <div className="precision-scale-labels" aria-hidden="true">
        <span>-100%</span>
        <span>-50%</span>
        <span>0%</span>
        <span>+50%</span>
        <span>+100%</span>
      </div>
    </section>
  );
}
