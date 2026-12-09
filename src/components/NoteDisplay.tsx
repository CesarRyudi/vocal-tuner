import {
  formatMidiNote,
  type NotationMode,
  type PitchInfo,
} from '../audio/noteMath';
import type { SignalState } from '../audio/pitchSmoother';

interface NoteDisplayProps {
  pitchInfo: PitchInfo | null;
  signalState: SignalState;
  isListening: boolean;
  notation: NotationMode;
}

export function NoteDisplay({
  pitchInfo,
  signalState,
  isListening,
  notation,
}: NoteDisplayProps) {
  const hasNote = pitchInfo !== null;
  const noteParts = hasNote ? formatMidiNote(pitchInfo.midi, notation) : null;
  const zone = hasNote ? pitchInfo.zone : 'idle';
  const direction = hasNote ? pitchInfo.direction : 'idle';
  const roundedCents = hasNote ? Math.round(pitchInfo.cents) : 0;

  const isFlat = hasNote && direction === 'flat';
  const isSharp = hasNote && direction === 'sharp';
  const isInTune = hasNote && direction === 'in-tune';
  const isFar = hasNote && zone === 'far';

  const signedCents = !hasNote
    ? '— ¢'
    : roundedCents === 0
      ? '0 ¢'
      : `${roundedCents > 0 ? '+' : ''}${roundedCents} ¢`;

  let actionLabel = 'Aguardando som';
  if (!isListening) {
    actionLabel = 'Toque em Ativar Microfone';
  } else if (!hasNote) {
    actionLabel = 'Cante ou toque uma nota...';
  } else if (signalState === 'holding') {
    actionLabel = `Última nota · ${signedCents}`;
  } else if (isInTune) {
    actionLabel = `✓ AFINADO · ${signedCents}`;
  } else if (isFlat) {
    actionLabel = `↑ SUBA O TOM · ${signedCents}`;
  } else {
    actionLabel = `${signedCents} · DESÇA O TOM ↓`;
  }

  return (
    <section
      className={`note-display ${signalState === 'holding' ? 'holding' : ''} ${notation}`}
      data-zone={zone}
      data-direction={direction}
      aria-live="polite"
    >
      <div className="note-stage-row">
        {/* Left Flat Indicator */}
        <div
          className={`side-cue flat ${isFlat ? 'active' : ''} ${isFlat && isFar ? 'strong' : ''}`}
          aria-hidden={!isFlat}
        >
          <span className="side-cue-arrows">{isFlat && isFar ? '«' : '‹'}</span>
          <span className="side-cue-text">♭ Abaixo</span>
        </div>

        {/* Center Hero Note */}
        <div className="note-hero-row">
          <span className="note-letter">
            {noteParts ? noteParts.base : '--'}
          </span>
          {noteParts && (
            <span className="note-meta">
              <span className="note-accidental">{noteParts.accidental}</span>
              <span className="note-octave">{noteParts.octave}</span>
            </span>
          )}
        </div>

        {/* Right Sharp Indicator */}
        <div
          className={`side-cue sharp ${isSharp ? 'active' : ''} ${isSharp && isFar ? 'strong' : ''}`}
          aria-hidden={!isSharp}
        >
          <span className="side-cue-arrows">{isSharp && isFar ? '»' : '›'}</span>
          <span className="side-cue-text">Acima ♯</span>
        </div>
      </div>

      <div className={`action-pill ${hasNote ? 'has-note' : ''}`}>
        {actionLabel}
      </div>
    </section>
  );
}
