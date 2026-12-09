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

  // Position of the singer's voice along the -50..+50 cents track (0%..100%)
  const pointerPercent = 50 + cents;
  const fillLeftPercent = cents < 0 ? pointerPercent : 50;
  const fillWidthPercent = Math.abs(cents);
  const sweetSpotWidthPercent = IN_TUNE_THRESHOLD_CENTS * 2; // 16% of track

  return (
    <section
      className={`meter-card ${isHolding ? 'holding' : ''}`}
      data-direction={direction}
      aria-label="Medidor de desvio da nota em cents"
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
        {/* Green ±8¢ center lock zone */}
        <div
          className={`precision-sweetspot ${direction === 'in-tune' ? 'locked' : ''}`}
          style={{ width: `${sweetSpotWidthPercent}%` }}
          aria-hidden="true"
        />

        {/* Scale ticks */}
        <div className="precision-ticks" aria-hidden="true">
          {TICKS.map((val) => (
            <span
              key={val}
              className={`precision-tick ${val === 0 ? 'zero' : MAJOR_TICKS.has(val) ? 'major' : 'minor'}`}
              style={{ left: `${50 + val}%` }}
            />
          ))}
        </div>

        {/* Center-anchored directional fill bar showing distance from target */}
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

        {/* Fixed target center line */}
        <div className="precision-zero-line" aria-hidden="true" />

        {/* Moving voice indicator puck */}
        <div
          className={`precision-puck ${hasPitch ? 'visible' : ''}`}
          style={{ left: `${pointerPercent}%` }}
          aria-hidden="true"
        />
      </div>

      <div className="precision-scale-labels" aria-hidden="true">
        <span>-50¢</span>
        <span>-25</span>
        <span>0</span>
        <span>+25</span>
        <span>+50¢</span>
      </div>
    </section>
  );
}
