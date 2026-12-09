import {
  beatsPerMeasure,
  computeRestsFromNotes,
  inferClef,
  midiToSpelling,
  quantizeDurationToType,
} from './musicTheory';
import type { ScoreNote, Song, SongTrack, TimeSignature } from './types';

interface RawMidiNote {
  midi: number;
  startTick: number;
  endTick: number;
  channel: number;
  velocity: number;
  lyric?: string;
}

interface RawMidiTrack {
  name: string;
  notes: RawMidiNote[];
}

class BinaryReader {
  private readonly view: DataView;
  private readonly bytes: Uint8Array;
  public offset = 0;

  constructor(buffer: ArrayBuffer | Uint8Array) {
    this.bytes =
      buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    this.view = new DataView(
      this.bytes.buffer,
      this.bytes.byteOffset,
      this.bytes.byteLength,
    );
  }

  get length(): number {
    return this.bytes.length;
  }

  readUint8(): number {
    if (this.offset >= this.bytes.length) return 0;
    return this.bytes[this.offset++];
  }

  readUint16(): number {
    if (this.offset + 2 > this.bytes.length) return 0;
    const val = this.view.getUint16(this.offset, false);
    this.offset += 2;
    return val;
  }

  readUint32(): number {
    if (this.offset + 4 > this.bytes.length) return 0;
    const val = this.view.getUint32(this.offset, false);
    this.offset += 4;
    return val;
  }

  readString(len: number): string {
    const end = Math.min(this.bytes.length, this.offset + len);
    const slice = this.bytes.subarray(this.offset, end);
    this.offset = end;
    return new TextDecoder('utf-8', { fatal: false }).decode(slice);
  }

  readBytes(len: number): Uint8Array {
    const end = Math.min(this.bytes.length, this.offset + len);
    const slice = this.bytes.subarray(this.offset, end);
    this.offset = end;
    return slice;
  }

  readVlq(): number {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      if (this.offset >= this.bytes.length) break;
      const byte = this.bytes[this.offset++];
      value = (value << 7) | (byte & 0x7f);
      if ((byte & 0x80) === 0) break;
    }
    return value;
  }
}

function quantizeBeat(beat: number): number {
  // Snap softly to 16th-note grid (0.25 beats) so human-played MIDI looks readable
  return Math.round(beat * 4) / 4;
}

/**
 * Extracts a clean monophonic melody line from a raw MIDI note list by picking
 * the highest pitch among simultaneous chord onsets and trimming overlaps.
 */
function buildMonophonicNotes(
  rawNotes: RawMidiNote[],
  ticksPerBeat: number,
  ts: TimeSignature,
  keyFifths: number,
): ScoreNote[] {
  if (rawNotes.length === 0) return [];

  const sorted = [...rawNotes].sort(
    (a, b) => a.startTick - b.startTick || b.midi - a.midi,
  );

  // Merge simultaneous chord notes (within 8% of a beat) -> keep top melody note
  const chordThresholdTicks = Math.max(1, ticksPerBeat * 0.08);
  const melodic: RawMidiNote[] = [];

  for (const n of sorted) {
    const prev = melodic[melodic.length - 1];
    if (prev && Math.abs(n.startTick - prev.startTick) <= chordThresholdTicks) {
      if (n.midi > prev.midi) {
        melodic[melodic.length - 1] = {
          ...n,
          lyric: n.lyric ?? prev.lyric,
        };
      } else if (!prev.lyric && n.lyric) {
        prev.lyric = n.lyric;
      }
      continue;
    }
    melodic.push({ ...n });
  }

  // Shift lead-in silence if song starts after bar 1 only? Preserve exact beat offsets
  // from beat 0 so measure alignment matches the original file.
  const measureLen = beatsPerMeasure(ts);
  const scoreNotes: ScoreNote[] = [];

  for (let i = 0; i < melodic.length; i++) {
    const cur = melodic[i];
    const next = melodic[i + 1];

    const startBeat = Math.max(0, quantizeBeat(cur.startTick / ticksPerBeat));
    let rawDurBeats = Math.max(
      0.25,
      (cur.endTick - cur.startTick) / ticksPerBeat,
    );

    if (next) {
      const nextStartBeat = Math.max(
        startBeat,
        quantizeBeat(next.startTick / ticksPerBeat),
      );
      if (nextStartBeat > startBeat) {
        rawDurBeats = Math.min(rawDurBeats, nextStartBeat - startBeat);
      }
    }

    const durationBeats = Math.max(0.25, quantizeBeat(rawDurBeats));
    const measureIndex = Math.floor(startBeat / measureLen);
    const beatInMeasure = Number(
      (startBeat - measureIndex * measureLen).toFixed(4),
    );
    const { step, alter, octave } = midiToSpelling(cur.midi, keyFifths);
    const { durationType, dotted } = quantizeDurationToType(durationBeats);

    scoreNotes.push({
      id: `n-${scoreNotes.length}`,
      index: scoreNotes.length,
      midi: cur.midi,
      step,
      alter,
      octave,
      startBeat,
      durationBeats,
      measure: measureIndex + 1,
      beatInMeasure,
      durationType,
      dotted,
      lyric: cur.lyric?.trim() || undefined,
    });
  }

  return scoreNotes;
}

function scoreTrackAsMelody(track: SongTrack): number {
  let score = 0;
  const lower = track.name.toLowerCase();
  if (/(vocal|voice|melod|lead|cant|soprano|tenor|alto|flut|violin)/.test(lower)) {
    score += 500;
  }
  if (/(bass|baixo|drum|perc|bateria)/.test(lower)) {
    score -= 150;
  }
  const avgMidi =
    track.notes.reduce((acc, n) => acc + n.midi, 0) / Math.max(1, track.notes.length);
  // Vocal/melodic sweet spot around C4..C6 (60..84)
  if (avgMidi >= 55 && avgMidi <= 84) {
    score += 120;
  }
  score += Math.min(200, track.notes.length);
  return score;
}

function cleanFileTitle(fileName?: string): string {
  if (!fileName) return 'Música MIDI';
  return (
    fileName
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim() || 'Música MIDI'
  );
}

/**
 * Parses a Standard MIDI File (SMF format 0 or 1) into the canonical Song model.
 */
export function parseMidi(
  buffer: ArrayBuffer | Uint8Array,
  fileName?: string,
): Song {
  const reader = new BinaryReader(buffer);
  const magic = reader.readString(4);
  if (magic !== 'MThd') {
    throw new Error('Arquivo MIDI inválido (cabeçalho MThd não encontrado).');
  }

  const headerLen = reader.readUint32();
  const format = reader.readUint16();
  const numTracks = reader.readUint16();
  const division = reader.readUint16();

  if (headerLen > 6) {
    reader.offset += headerLen - 6;
  }

  // Standard PPQN division (fallback 480 if SMPTE bit set)
  const ticksPerBeat = (division & 0x8000) === 0 && division > 0 ? division : 480;

  let bpm = 100;
  let tempoFound = false;
  let timeSignature: TimeSignature = { beats: 4, beatType: 4 };
  let keySignatureFifths = 0;
  let firstTrackTitle: string | undefined;

  const rawTracks: RawMidiTrack[] = [];

  for (let t = 0; t < numTracks && reader.offset < reader.length; t++) {
    const chunkId = reader.readString(4);
    const chunkLen = reader.readUint32();
    const chunkEnd = Math.min(reader.length, reader.offset + chunkLen);

    if (chunkId !== 'MTrk') {
      reader.offset = chunkEnd;
      continue;
    }

    let absTick = 0;
    let runningStatus = 0;
    let trackName = '';
    const activeNotes = new Map<string, RawMidiNote[]>();
    const finishedNotes: RawMidiNote[] = [];
    const lyricsByTick = new Map<number, string>();

    while (reader.offset < chunkEnd) {
      const delta = reader.readVlq();
      absTick += delta;

      if (reader.offset >= chunkEnd) break;
      let status = reader.readUint8();

      if (status < 0x80) {
        // Running status: current byte is actually first data byte
        reader.offset -= 1;
        status = runningStatus;
      } else if (status < 0xf0) {
        runningStatus = status;
      }

      if (status === 0xff) {
        // Meta event
        const metaType = reader.readUint8();
        const metaLen = reader.readVlq();
        const data = reader.readBytes(metaLen);

        if (metaType === 0x03) {
          const decoded = new TextDecoder('utf-8', { fatal: false })
            .decode(data)
            .trim();
          if (decoded) {
            trackName = decoded;
            if (!firstTrackTitle && t === 0) firstTrackTitle = decoded;
          }
        } else if (metaType === 0x05) {
          const text = new TextDecoder('utf-8', { fatal: false })
            .decode(data)
            .trim();
          if (text) lyricsByTick.set(absTick, text);
        } else if (metaType === 0x51 && data.length >= 3 && !tempoFound) {
          const usPerBeat = (data[0] << 16) | (data[1] << 8) | data[2];
          if (usPerBeat > 0) {
            bpm = Math.max(30, Math.min(260, Math.round(60_000_000 / usPerBeat)));
            tempoFound = true;
          }
        } else if (metaType === 0x58 && data.length >= 2) {
          const beats = data[0];
          const beatType = Math.pow(2, data[1]);
          if (beats > 0 && beatType >= 1 && beatType <= 16) {
            timeSignature = { beats, beatType };
          }
        } else if (metaType === 0x59 && data.length >= 1) {
          const signedFifths = data[0] > 127 ? data[0] - 256 : data[0];
          if (signedFifths >= -7 && signedFifths <= 7) {
            keySignatureFifths = signedFifths;
          }
        } else if (metaType === 0x2f) {
          break;
        }
        continue;
      }

      if (status === 0xf0 || status === 0xf7) {
        // SysEx
        const sysexLen = reader.readVlq();
        reader.offset = Math.min(chunkEnd, reader.offset + sysexLen);
        continue;
      }

      const eventType = status & 0xf0;
      const channel = status & 0x0f;

      if (eventType === 0x90 || eventType === 0x80) {
        const midi = reader.readUint8() & 0x7f;
        const velocity = reader.readUint8() & 0x7f;
        const key = `${channel}:${midi}`;

        if (eventType === 0x90 && velocity > 0) {
          const pending: RawMidiNote = {
            midi,
            startTick: absTick,
            endTick: absTick + ticksPerBeat,
            channel,
            velocity,
            lyric: lyricsByTick.get(absTick),
          };
          const stack = activeNotes.get(key) ?? [];
          stack.push(pending);
          activeNotes.set(key, stack);
        } else {
          const stack = activeNotes.get(key);
          if (stack && stack.length > 0) {
            const started = stack.shift()!;
            started.endTick = Math.max(started.startTick + 1, absTick);
            finishedNotes.push(started);
          }
        }
      } else if (
        eventType === 0xa0 ||
        eventType === 0xb0 ||
        eventType === 0xe0
      ) {
        reader.offset += 2;
      } else if (eventType === 0xc0 || eventType === 0xd0) {
        reader.offset += 1;
      }
    }

    // Close any dangling note-on events
    for (const stack of activeNotes.values()) {
      for (const note of stack) {
        note.endTick = Math.max(note.startTick + Math.round(ticksPerBeat / 2), absTick);
        finishedNotes.push(note);
      }
    }

    if (finishedNotes.length > 0) {
      rawTracks.push({
        name: trackName || `Faixa ${rawTracks.length + 1}`,
        notes: finishedNotes,
      });
    }

    reader.offset = chunkEnd;
  }

  // Format 0 files often combine channels in a single track: split by channel if needed
  let candidateTracks = rawTracks;
  if (format === 0 && rawTracks.length === 1) {
    const byChannel = new Map<number, RawMidiNote[]>();
    for (const n of rawTracks[0].notes) {
      const list = byChannel.get(n.channel) ?? [];
      list.push(n);
      byChannel.set(n.channel, list);
    }
    if (byChannel.size > 1) {
      candidateTracks = Array.from(byChannel.entries())
        .sort(([a], [b]) => a - b)
        .map(([ch, notes]) => ({
          name: ch === 9 ? 'Percussão (Canal 10)' : `Canal ${ch + 1}`,
          notes,
        }));
    }
  }

  // Prefer melodic tracks (exclude MIDI drum channel 9 unless nothing else exists)
  const melodicRaw = candidateTracks.filter((tr) =>
    tr.notes.some((n) => n.channel !== 9),
  );
  const usableRaw = melodicRaw.length > 0 ? melodicRaw : candidateTracks;

  const tracks: SongTrack[] = [];
  for (let i = 0; i < usableRaw.length; i++) {
    const raw = usableRaw[i];
    const melodicNotesOnly =
      melodicRaw.length > 0
        ? raw.notes.filter((n) => n.channel !== 9)
        : raw.notes;
    const notes = buildMonophonicNotes(
      melodicNotesOnly,
      ticksPerBeat,
      timeSignature,
      keySignatureFifths,
    );
    if (notes.length === 0) continue;

    const rests = computeRestsFromNotes(notes, timeSignature);
    const midis = notes.map((n) => n.midi);
    tracks.push({
      id: `track-${i + 1}`,
      name: raw.name || `Faixa ${i + 1}`,
      clef: inferClef(notes),
      notes,
      rests,
      minMidi: Math.min(...midis),
      maxMidi: Math.max(...midis),
    });
  }

  if (tracks.length === 0) {
    throw new Error('Nenhuma nota melódica encontrada neste arquivo MIDI.');
  }

  // Pick the strongest melodic/vocal track as default active track
  let bestTrack = tracks[0];
  let bestScore = -Infinity;
  for (const track of tracks) {
    const sc = scoreTrackAsMelody(track);
    if (sc > bestScore) {
      bestScore = sc;
      bestTrack = track;
    }
  }

  const totalMeasures = Math.max(
    1,
    ...tracks.flatMap((tr) => tr.notes.map((n) => n.measure)),
  );

  const title =
    (firstTrackTitle && firstTrackTitle.length >= 2 && !/^track\s*\d+/i.test(firstTrackTitle)
      ? firstTrackTitle
      : null) ?? cleanFileTitle(fileName);

  return {
    id: `midi-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title,
    sourceFormat: 'midi',
    fileName,
    bpm,
    timeSignature,
    keySignatureFifths,
    tracks,
    activeTrackId: bestTrack.id,
    totalMeasures,
    createdAt: Date.now(),
  };
}
