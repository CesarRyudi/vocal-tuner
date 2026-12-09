import type { TunerError, TunerStatus } from '../audio/useVocalTuner';

interface MicControlsProps {
  status: TunerStatus;
  error: TunerError | null;
  onToggle: () => void;
}

export function MicControls({ status, error, onToggle }: MicControlsProps) {
  const isListening = status === 'listening';
  const isRequesting = status === 'requesting';

  return (
    <footer className="mic-controls">
      {error && (
        <div className="error-banner" role="alert">
          {error.message}
        </div>
      )}

      <button
        type="button"
        className={`mic-btn ${isListening ? 'listening' : 'start'}`}
        onClick={onToggle}
        disabled={isRequesting}
        aria-pressed={isListening}
      >
        {isListening ? (
          <>
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="6" y="4" width="4" height="16" rx="1" />
              <rect x="14" y="4" width="4" height="16" rx="1" />
            </svg>
            <span>Pausar Microfone</span>
          </>
        ) : (
          <>
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.3"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" x2="12" y1="19" y2="22" />
            </svg>
            <span>
              {isRequesting ? 'Conectando microfone...' : 'Ativar Microfone'}
            </span>
          </>
        )}
      </button>
    </footer>
  );
}
