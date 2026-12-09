import { BUILTIN_SONGS } from './builtinSongs';
import type { Song, SongProgress } from './types';

const REPERTOIRE_KEY = 'vocal-tuner-repertoire-v1';

interface StoredRepertoire {
  userSongs: Song[];
  builtinProgress: Record<string, SongProgress>;
  activeSongId: string | null;
}

function readStorage(): StoredRepertoire {
  try {
    const raw = localStorage.getItem(REPERTOIRE_KEY);
    if (!raw) {
      return { userSongs: [], builtinProgress: {}, activeSongId: null };
    }
    const parsed = JSON.parse(raw) as Partial<StoredRepertoire>;
    return {
      userSongs: Array.isArray(parsed.userSongs) ? parsed.userSongs : [],
      builtinProgress:
        parsed.builtinProgress && typeof parsed.builtinProgress === 'object'
          ? parsed.builtinProgress
          : {},
      activeSongId:
        typeof parsed.activeSongId === 'string' ? parsed.activeSongId : null,
    };
  } catch {
    return { userSongs: [], builtinProgress: {}, activeSongId: null };
  }
}

function writeStorage(data: StoredRepertoire): void {
  try {
    localStorage.setItem(REPERTOIRE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota or private mode failures
  }
}

export function loadRepertoire(): { songs: Song[]; activeSongId: string } {
  const stored = readStorage();
  const builtinsWithProgress = BUILTIN_SONGS.map((song) => ({
    ...song,
    progress: stored.builtinProgress[song.id] ?? song.progress,
  }));

  const songs = [...stored.userSongs, ...builtinsWithProgress];
  const validActive =
    stored.activeSongId && songs.some((s) => s.id === stored.activeSongId)
      ? stored.activeSongId
      : songs[0].id;

  return { songs, activeSongId: validActive };
}

export function saveRepertoire(songs: Song[], activeSongId: string): void {
  const userSongs = songs.filter((s) => s.sourceFormat !== 'builtin');
  const builtinProgress: Record<string, SongProgress> = {};
  for (const s of songs) {
    if (s.sourceFormat === 'builtin' && s.progress) {
      builtinProgress[s.id] = s.progress;
    }
  }
  writeStorage({ userSongs, builtinProgress, activeSongId });
}

export function mergeSongProgress(
  existing: SongProgress | undefined,
  patch: Partial<SongProgress>,
): SongProgress {
  const mergedSections = Array.from(
    new Set([
      ...(existing?.masteredSections ?? []),
      ...(patch.masteredSections ?? []),
    ]),
  );

  const bestRhythmScore =
    patch.bestRhythmScore !== undefined
      ? Math.max(existing?.bestRhythmScore ?? 0, patch.bestRhythmScore)
      : existing?.bestRhythmScore;

  return {
    noteByNoteCompleted:
      patch.noteByNoteCompleted ?? existing?.noteByNoteCompleted,
    masteredSections: mergedSections.length > 0 ? mergedSections : undefined,
    bestRhythmScore,
    lastPracticedAt: Date.now(),
  };
}
