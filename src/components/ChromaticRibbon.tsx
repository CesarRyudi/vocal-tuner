import {
  formatMidiNote,
  IN_TUNE_THRESHOLD_CENTS,
  type NotationMode,
  type PitchInfo,
} from '../audio/noteMath';

interface ChromaticRibbonProps {
  pitchInfo: PitchInfo | null;
  notation: NotationMode;
}

const STEP_PX = 96;
const VISIBLE_SEMITONE_RADIUS = 4;
const OFFSETS = Array.from(
  { length: VISIBLE_SEMITONE_RADIUS * 2 + 1 },
  (_, i) => i - VISIBLE_SEMITONE_RADIUS,
);
const SUB_TICKS = [10, 20, 30, 40, 50, 60, 70, 80, 90];

export function ChromaticRibbon({ pitchInfo, notation }: ChromaticRibbonProps) {
  const midiFloat = pitchInfo?.midiFloat ?? 69; // Rest on A4 when idle
  const anchorMidi = Math.round(midiFloat);
  const translateX = -(midiFloat - anchorMidi) * STEP_PX;
  const sweetSpotWidthPx = (IN_TUNE_THRESHOLD_CENTS / 100) * 2 * STEP_PX;
  const isActive = pitchInfo !== null;

  return (
    <section className="ribbon-card" aria-label="Escala cromática" role="img">
      <div className="ribbon-labels">
        <span>← Mais grave</span>
        <span>Escala cromática</span>
        <span>Mais agudo →</span>
      </div>

      <div className="ribbon-viewport">
        <div
          className="ribbon-sweetspot"
          style={{ width: `${sweetSpotWidthPx}px` }}
          aria-hidden="true"
        />
        <div className="ribbon-needle" aria-hidden="true" />

        <div
          className="ribbon-track"
          style={{ transform: `translate3d(${translateX}px, 0, 0)` }}
        >
          {OFFSETS.map((offset) => {
            const midi = anchorMidi + offset;
            const note = formatMidiNote(midi, notation);
            const isNearest = isActive && offset === 0;
            const isInTune = isNearest && pitchInfo.zone === 'in-tune';

            return (
              <div
                key={midi}
                className="ribbon-slot"
                style={{
                  width: `${STEP_PX}px`,
                  left: `calc(50% + ${offset * STEP_PX}px)`,
                }}
              >
                <div
                  className={`ribbon-note-label ${isNearest ? 'nearest' : ''} ${isInTune ? 'in-tune' : ''}`}
                >
                  <span>{note.compact}</span>
                  <span className="ribbon-note-oct">{note.octave}</span>
                </div>

                <div className="ribbon-ticks">
                  <span
                    className={`ribbon-tick major ${isNearest ? 'nearest' : ''}`}
                    style={{ left: '50%' }}
                  />
                  {SUB_TICKS.map((cents) => (
                    <span
                      key={cents}
                      className={`ribbon-tick ${cents === 50 ? 'half' : 'minor'}`}
                      style={{ left: `${50 + cents}%` }}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
