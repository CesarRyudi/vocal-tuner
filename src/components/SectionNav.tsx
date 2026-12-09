export type AppSection = 'tuner' | 'repertoire' | 'practice';

interface SectionNavProps {
  activeSection: AppSection;
  onSelect: (section: AppSection) => void;
  songCount?: number;
  hasActiveSong?: boolean;
}

const NAV_ITEMS: ReadonlyArray<{
  id: AppSection;
  label: string;
}> = [
  { id: 'tuner', label: 'Afinador' },
  { id: 'repertoire', label: 'Repertório' },
  { id: 'practice', label: 'Treino' },
];

export function SectionNav({
  activeSection,
  onSelect,
  songCount,
  hasActiveSong,
}: SectionNavProps) {
  return (
    <nav className="section-nav" aria-label="Seções do aplicativo">
      {NAV_ITEMS.map((item) => {
        const isActive = activeSection === item.id;
        return (
          <button
            key={item.id}
            type="button"
            className={`section-nav-btn ${isActive ? 'active' : ''}`}
            onClick={() => onSelect(item.id)}
            aria-current={isActive ? 'page' : undefined}
          >
            <span className="section-nav-icon" aria-hidden="true">
              {item.id === 'tuner' && (
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M2 12h3l2.5-7 4 14 3.5-10 2.5 5 2-2H22" />
                </svg>
              )}
              {item.id === 'repertoire' && (
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M9 18V5l12-2v13" />
                  <circle cx="6" cy="18" r="3" />
                  <circle cx="18" cy="16" r="3" />
                </svg>
              )}
              {item.id === 'practice' && (
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="3" y="4" width="18" height="16" rx="3" />
                  <path d="M7 9h10" />
                  <path d="M7 13h6" />
                  <circle cx="16.5" cy="14" r="1.5" fill="currentColor" />
                </svg>
              )}
            </span>
            <span className="section-nav-label">{item.label}</span>
            {item.id === 'repertoire' && typeof songCount === 'number' && songCount > 0 && (
              <span className="section-nav-badge">{songCount}</span>
            )}
            {item.id === 'practice' && hasActiveSong && !isActive && (
              <span className="section-nav-dot" aria-hidden="true" />
            )}
          </button>
        );
      })}
    </nav>
  );
}
