import { useEffect, useRef, useState } from 'react';
import { formatMidiNote, type NotationMode } from '../audio/noteMath';
import { sharedSynth } from '../audio/synthEngine';
import { importMusicFile } from '../music/importSong';
import { formatKeySignatureName, getActiveTrack } from '../music/musicTheory';
import {
  DEFAULT_TRANSPOSITION,
  formatTranspositionBadge,
  totalTranspositionSemitones,
  transposeKeyFifths,
} from '../music/transpose';
import type { Song } from '../music/types';

interface RepertoireSectionProps {
  songs: Song[];
  activeSongId: string;
  notation: NotationMode;
  a4Hz: number;
  onImportSong: (song: Song) => void;
  onSelectTrack: (songId: string, trackId: string) => void;
  onDeleteSong: (songId: string) => void;
  onPracticeSong: (songId: string) => void;
}

export function RepertoireSection({
  songs,
  activeSongId,
  notation,
  a4Hz,
  onImportSong,
  onSelectTrack,
  onDeleteSong,
  onPracticeSong,
}: RepertoireSectionProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const [playingSongId, setPlayingSongId] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      sharedSynth.stopAll();
    };
  }, []);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setImportError(null);
    setImportSuccess(null);
    setImporting(true);

    try {
      const file = files[0];
      const song = await importMusicFile(file);
      onImportSong(song);
      setImportSuccess(
        `"${song.title}" importada (${song.tracks.length} ${song.tracks.length === 1 ? 'faixa' : 'faixas'}, ${song.totalMeasures} compassos).`,
      );
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : 'Não foi possível ler este arquivo musical.',
      );
    } finally {
      setImporting(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleTogglePreview = (song: Song) => {
    if (playingSongId === song.id) {
      sharedSynth.stopAll();
      setPlayingSongId(null);
      return;
    }

    const track = getActiveTrack(song);
    const totalShift = totalTranspositionSemitones(
      song.transpose ?? DEFAULT_TRANSPOSITION,
    );
    const secPerBeat = 60 / Math.max(30, song.bpm);
    const previewNotes = track.notes.slice(0, 48).map((n) => ({
      index: n.index,
      midi: n.midi + totalShift,
      startSec: n.startBeat * secPerBeat,
      durationSec: n.durationBeats * secPerBeat,
    }));

    setPlayingSongId(song.id);
    sharedSynth.playSequence(previewNotes, {
      a4Hz,
      onComplete: () => setPlayingSongId(null),
    });
  };

  const userSongs = songs.filter((s) => s.sourceFormat !== 'builtin');
  const builtinSongs = songs.filter((s) => s.sourceFormat === 'builtin');

  const renderSongCard = (song: Song) => {
    const track = getActiveTrack(song);
    const isSelected = song.id === activeSongId;
    const isPlaying = playingSongId === song.id;
    const transpose = song.transpose ?? DEFAULT_TRANSPOSITION;
    const totalShift = totalTranspositionSemitones(transpose);
    const transposeBadge = formatTranspositionBadge(transpose);
    const minNote = formatMidiNote(track.minMidi + totalShift, notation).full;
    const maxNote = formatMidiNote(track.maxMidi + totalShift, notation).full;
    const effectiveFifths = transposeKeyFifths(
      song.keySignatureFifths,
      transpose.semitoneShift,
    );
    const keyName = formatKeySignatureName(effectiveFifths, notation);
    const badgeLabel =
      song.sourceFormat === 'musicxml'
        ? 'MusicXML'
        : song.sourceFormat === 'midi'
          ? 'MIDI'
          : 'Exemplo';

    return (
      <article
        key={song.id}
        className={`song-card ${isSelected ? 'selected' : ''}`}
      >
        <div className="song-card-top">
          <div className="song-card-title-group">
            <div className="song-card-heading">
              <h3>{song.title}</h3>
              <span className={`format-badge ${song.sourceFormat}`}>
                {badgeLabel}
              </span>
            </div>
            {(song.composer || song.fileName) && (
              <p className="song-card-sub">
                {song.composer || song.fileName}
              </p>
            )}
          </div>

          {song.sourceFormat !== 'builtin' && (
            <button
              type="button"
              className="icon-btn danger"
              onClick={() => {
                if (isPlaying) {
                  sharedSynth.stopAll();
                  setPlayingSongId(null);
                }
                onDeleteSong(song.id);
              }}
              aria-label={`Remover ${song.title}`}
              title="Remover música"
            >
              ✕
            </button>
          )}
        </div>

        <div className="song-meta-row">
          <span className="meta-pill">{song.bpm} BPM</span>
          <span className="meta-pill">
            {song.timeSignature.beats}/{song.timeSignature.beatType}
          </span>
          <span className="meta-pill">{keyName}</span>
          <span className="meta-pill">
            {song.totalMeasures} comp. · {track.notes.length} notas
          </span>
          <span className="meta-pill mono">
            {minNote}–{maxNote}
          </span>
          {transposeBadge && (
            <span className="meta-pill transpose-pill">{transposeBadge}</span>
          )}
        </div>

        {song.tracks.length > 1 && (
          <label className="track-select-row">
            <span>Faixa / Voz:</span>
            <select
              value={song.activeTrackId}
              onChange={(e) => onSelectTrack(song.id, e.target.value)}
            >
              {song.tracks.map((tr) => (
                <option key={tr.id} value={tr.id}>
                  {tr.name} ({tr.notes.length} notas)
                </option>
              ))}
            </select>
          </label>
        )}

        {song.progress && (
          <div className="song-progress-row">
            {song.progress.noteByNoteCompleted && (
              <span className="progress-tag done">✓ Nota a Nota</span>
            )}
            {song.progress.masteredSections &&
              song.progress.masteredSections.length > 0 && (
                <span className="progress-tag done">
                  ✓ {song.progress.masteredSections.length}{' '}
                  {song.progress.masteredSections.length === 1
                    ? 'trecho'
                    : 'trechos'}
                </span>
              )}
            {typeof song.progress.bestRhythmScore === 'number' && (
              <span className="progress-tag score">
                Ritmo: {song.progress.bestRhythmScore}%
              </span>
            )}
          </div>
        )}

        <div className="song-card-actions">
          <button
            type="button"
            className={`btn-secondary ${isPlaying ? 'playing' : ''}`}
            onClick={() => handleTogglePreview(song)}
          >
            {isPlaying ? '■ Parar prévia' : '▶ Ouvir'}
          </button>

          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              sharedSynth.stopAll();
              setPlayingSongId(null);
              onPracticeSong(song.id);
            }}
          >
            Praticar →
          </button>
        </div>
      </article>
    );
  };

  return (
    <div className="repertoire-view">
      <section className="section-header">
        <h1>Repertório</h1>
        <p>
          Importe suas músicas em <strong>MIDI</strong> ou{' '}
          <strong>MusicXML</strong> para estudar direto na partitura.
        </p>
      </section>

      <div
        className={`import-dropzone ${isDragging ? 'dragging' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          void handleFiles(e.dataTransfer.files);
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".mid,.midi,.musicxml,.xml,.mxl"
          className="sr-only"
          onChange={(e) => void handleFiles(e.target.files)}
        />

        <div className="import-dropzone-icon" aria-hidden="true">
          𝄞
        </div>
        <div className="import-dropzone-copy">
          <strong>
            {importing
              ? 'Lendo arquivo musical...'
              : 'Envie sua música ou partitura'}
          </strong>
          <span>
            Arraste aqui ou escolha um arquivo <code>.mid</code>,{' '}
            <code>.midi</code>, <code>.musicxml</code>, <code>.xml</code> ou{' '}
            <code>.mxl</code>
          </span>
        </div>

        <button
          type="button"
          className="btn-primary"
          disabled={importing}
          onClick={() => fileInputRef.current?.click()}
        >
          {importing ? 'Importando...' : 'Escolher arquivo'}
        </button>
      </div>

      {importError && (
        <div className="error-banner" role="alert">
          {importError}
        </div>
      )}

      {importSuccess && (
        <div className="success-banner" role="status">
          {importSuccess}
        </div>
      )}

      {userSongs.length > 0 && (
        <section className="song-group">
          <h2 className="group-heading">Minhas músicas ({userSongs.length})</h2>
          <div className="song-grid">{userSongs.map(renderSongCard)}</div>
        </section>
      )}

      <section className="song-group">
        <h2 className="group-heading">
          Exemplos prontos para praticar ({builtinSongs.length})
        </h2>
        <div className="song-grid">{builtinSongs.map(renderSongCard)}</div>
      </section>
    </div>
  );
}
