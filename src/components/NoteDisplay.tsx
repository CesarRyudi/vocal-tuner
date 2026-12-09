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
  const roundedCents = hasNote ? Math.round(pitchInfo.cents) : 0;

  const formattedCents = !hasNote
    ? '— ¢'
    : roundedCents === 0
      ? '0 ¢'
      : `${roundedCents > 0 ? '+' : ''}${roundedCents} ¢`;

  let hintText = '';
  if (!isListening) {
    hintText = 'Toque em Ativar Microfone para começar';
  } else if (!hasNote) {
    hintText = 'Cante ou toque uma nota...';
  } else if (signalState === 'holding') {
    hintText = 'Última nota detectada';
  } else if (pitchInfo.direction === 'in-tune') {
    hintText = 'Afinado';
  } else if (pitchInfo.direction === 'flat') {
    hintText = 'Um pouco abaixo — suba o tom';
  } else {
    hintText = 'Um pouco acima — desça o tom';
  }

  return (
    <section
      className={`note-display ${signalState === 'holding' ? 'holding' : ''} ${notation}`}
      data-zone={zone}
      aria-live="polite"
    >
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

      <div className="direction-strip">
        <span
          className={`dir-indicator left ${hasNote && pitchInfo.direction === 'flat' ? 'active' : ''}`}
        >
          ▼ Abaixo
        </span>

        <span className="cents-pill">{formattedCents}</span>

        <span
          className={`dir-indicator right ${hasNote && pitchInfo.direction === 'sharp' ? 'active' : ''}`}
        >
          Acima ▲
        </span>
      </div>

      <p className="status-hint">{hintText}</p>
    </section>
  );
}
