import { useEffect, useRef, useState } from 'react';
import { INPUT_PROFILES, type InputProfile } from '../audio/inputProfiles';
import type { NotationMode } from '../audio/noteMath';
import type { SmoothingPreset } from '../audio/pitchSmoother';

interface TopBarProps {
  isListening: boolean;
  inputProfile: InputProfile;
  onToggleInputProfile: () => void;
  notation: NotationMode;
  onToggleNotation: () => void;
  smoothing: SmoothingPreset;
  onToggleSmoothing: () => void;
  a4Hz: number;
  onChangeA4: (next: number) => void;
}

const MIN_A4 = 430;
const MAX_A4 = 450;

export function TopBar({
  isListening,
  inputProfile,
  onToggleInputProfile,
  notation,
  onToggleNotation,
  smoothing,
  onToggleSmoothing,
  a4Hz,
  onChangeA4,
}: TopBarProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!popoverOpen) return;
    const handleOutside = (e: PointerEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node)
      ) {
        setPopoverOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, [popoverOpen]);

  const profileConfig = INPUT_PROFILES[inputProfile];

  return (
    <header className="top-bar" ref={popoverRef}>
      <div className="brand">
        <span
          className={`brand-dot ${isListening ? 'listening' : ''}`}
          aria-hidden="true"
        />
        <span>Afinador</span>
      </div>

      <div className="top-controls">
        <button
          type="button"
          className={`chip-btn ${inputProfile === 'instrument' ? 'active-alt' : ''}`}
          onClick={onToggleInputProfile}
          aria-label="Alternar perfil entre Voz e Instrumento"
          title={`Perfil de captação: ${profileConfig.label}`}
        >
          {profileConfig.shortLabel}
        </button>

        <button
          type="button"
          className={`chip-btn ${notation === 'solfege' ? 'active' : ''}`}
          onClick={onToggleNotation}
          aria-label="Alternar notação entre C D E e Dó Ré Mi"
          title="Alternar cifra / solfejo"
        >
          {notation === 'letter' ? 'C D E' : 'Dó Ré'}
        </button>

        {inputProfile === 'voice' && (
          <button
            type="button"
            className={`chip-btn ${smoothing === 'smooth' ? 'active' : ''}`}
            onClick={onToggleSmoothing}
            aria-label="Alternar suavização para vibrato"
            title="Modo de suavização para vibrato"
          >
            {smoothing === 'smooth' ? 'Vibrato' : 'Normal'}
          </button>
        )}

        <button
          type="button"
          className={`chip-btn mono ${a4Hz !== 440 ? 'active' : ''}`}
          onClick={() => setPopoverOpen((prev) => !prev)}
          aria-expanded={popoverOpen}
          aria-label="Calibrar referência Lá 4"
        >
          {a4Hz}Hz
        </button>
      </div>

      {popoverOpen && (
        <div className="a4-popover" role="dialog" aria-label="Calibração A4">
          <div className="a4-popover-header">
            <span>Referência A4</span>
            {a4Hz !== 440 && (
              <button
                type="button"
                className="a4-reset"
                onClick={() => onChangeA4(440)}
              >
                Resetar 440
              </button>
            )}
          </div>
          <div className="a4-stepper">
            <button
              type="button"
              className="stepper-btn"
              onClick={() => onChangeA4(Math.max(MIN_A4, a4Hz - 1))}
              disabled={a4Hz <= MIN_A4}
              aria-label="Diminuir frequência de referência"
            >
              −
            </button>
            <span className="a4-value">{a4Hz} Hz</span>
            <button
              type="button"
              className="stepper-btn"
              onClick={() => onChangeA4(Math.min(MAX_A4, a4Hz + 1))}
              disabled={a4Hz >= MAX_A4}
              aria-label="Aumentar frequência de referência"
            >
              +
            </button>
          </div>
        </div>
      )}
    </header>
  );
}
