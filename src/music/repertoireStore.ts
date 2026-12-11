import { BUILTIN_SONGS } from './builtinSongs';
import type { Song, SongProgress, SongTransposition } from './types';

const REPERTOIRE_KEY = 'vocal-tuner-repertoire-v1';

interface StoredRepertoire {
  userSongs: Song[];
  builtinProgress: Record<string, SongProgress>;
  builtinTranspose: Record<string, SongTransposition>;
  builtinOverrides: Record<string, Song>;
  activeSongId: string | null;
}

function readStorage(): StoredRepertoire {
  try {
    const raw = localStorage.getItem(REPERTOIRE_KEY);
    if (!raw) {
      return {
        userSongs: [],
        builtinProgress: {},
        builtinTranspose: {},
        builtinOverrides: {},
        activeSongId: null,
      };
    }
    const parsed = JSON.parse(raw) as Partial<StoredRepertoire>;
    return {
      userSongs: Array.isArray(parsed.userSongs) ? parsed.userSongs : [],
      builtinProgress:
        parsed.builtinProgress && typeof parsed.builtinProgress === 'object'
          ? parsed.builtinProgress
          : {},
      builtinTranspose:
        parsed.builtinTranspose && typeof parsed.builtinTranspose === 'object'
          ? parsed.builtinTranspose
          : {},
      builtinOverrides:
        parsed.builtinOverrides && typeof parsed.builtinOverrides === 'object'
          ? parsed.builtinOverrides
          : {},
      activeSongId:
        typeof parsed.activeSongId === 'string' ? parsed.activeSongId : null,
    };
  } catch {
    return {
      userSongs: [],
      builtinProgress: {},
      builtinTranspose: {},
      builtinOverrides: {},
      activeSongId: null,
    };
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
  const builtinsWithState = BUILTIN_SONGS.map((song) => {
    const base = stored.builtinOverrides[song.id] ?? song;
    return {
      ...base,
      progress: stored.builtinProgress[song.id] ?? base.progress,
      transpose: stored.builtinTranspose[song.id] ?? base.transpose,
    };
  });

  const songs = [...stored.userSongs, ...builtinsWithState];
  const validActive =
    stored.activeSongId && songs.some((s) => s.id === stored.activeSongId)
      ? stored.activeSongId
      : songs[0].id;

  return { songs, activeSongId: validActive };
}

export function saveRepertoire(songs: Song[], activeSongId: string): void {
  const userSongs = songs.filter((s) => s.sourceFormat !== 'builtin');
  const builtinProgress: Record<string, SongProgress> = {};
  const builtinTranspose: Record<string, SongTransposition> = {};
  const builtinOverrides: Record<string, Song> = {};

  for (const s of songs) {
    if (s.sourceFormat === 'builtin') {
      if (s.progress) builtinProgress[s.id] = s.progress;
      if (s.transpose) builtinTranspose[s.id] = s.transpose;
      if (s.isEdited) builtinOverrides[s.id] = s;
    }
  }
  writeStorage({
    userSongs,
    builtinProgress,
    builtinTranspose,
    builtinOverrides,
    activeSongId,
  });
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
