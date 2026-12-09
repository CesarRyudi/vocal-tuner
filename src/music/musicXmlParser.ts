import {
  beatsPerMeasure,
  inferClef,
  pitchToMidi,
  quantizeDurationToType,
} from './musicTheory';
import type {
  ClefType,
  NoteDurationType,
  NoteStep,
  ScoreNote,
  ScoreRest,
  Song,
  SongTrack,
  TimeSignature,
} from './types';
import { childText, findChild, findChildren, parseXml, type XmlNode } from './xmlLite';

const VALID_STEPS = new Set<NoteStep>(['C', 'D', 'E', 'F', 'G', 'A', 'B']);

function mapXmlDurationType(
  xmlType: string | undefined,
  durationBeats: number,
): { durationType: NoteDurationType; dotted: boolean } {
  switch (xmlType) {
    case 'whole':
      return { durationType: 'whole', dotted: false };
    case 'half':
      return { durationType: 'half', dotted: false };
    case 'quarter':
      return { durationType: 'quarter', dotted: false };
    case 'eighth':
      return { durationType: 'eighth', dotted: false };
    case '16th':
    case '32nd':
    case '64th':
      return { durationType: 'sixteenth', dotted: false };
    default:
      return quantizeDurationToType(durationBeats);
  }
}

function extractTempoFromMeasure(measure: XmlNode): number | null {
  for (const child of measure.children) {
    if (child.tag === 'sound' && child.attrs.tempo) {
      const val = Number(child.attrs.tempo);
      if (Number.isFinite(val) && val >= 25 && val <= 300) {
        return Math.round(val);
      }
    }
    if (child.tag === 'direction') {
      const sound = findChild(child, 'sound');
      if (sound?.attrs.tempo) {
        const val = Number(sound.attrs.tempo);
        if (Number.isFinite(val) && val >= 25 && val <= 300) {
          return Math.round(val);
        }
      }
      for (const dirType of findChildren(child, 'direction-type')) {
        const metronome = findChild(dirType, 'metronome');
        const perMin = metronome ? childText(metronome, 'per-minute') : undefined;
        if (perMin) {
          const val = Number(perMin);
          if (Number.isFinite(val) && val >= 25 && val <= 300) {
            return Math.round(val);
          }
        }
      }
    }
  }
  return null;
}

function cleanTitle(fileName?: string): string {
  if (!fileName) return 'Partitura MusicXML';
  return (
    fileName
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim() || 'Partitura MusicXML'
  );
}

/**
 * Parses an uncompressed MusicXML document (score-partwise) into the canonical
 * Song model, preserving faithful pitch spelling, key/time signatures, clefs,
 * ties, rests, lyrics, and selectable parts.
 */
export function parseMusicXml(xmlText: string, fileName?: string): Song {
  const root = parseXml(xmlText);
  if (root.tag !== 'score-partwise' && root.tag !== 'score-timewise') {
    throw new Error(
      `Documento XML não reconhecido como MusicXML (tag raiz: <${root.tag}>).`,
    );
  }

  // Extract metadata
  const workNode = findChild(root, 'work');
  const workTitle = workNode ? childText(workNode, 'work-title') : undefined;
  const movementTitle = childText(root, 'movement-title');
  const title = workTitle || movementTitle || cleanTitle(fileName);

  const identification = findChild(root, 'identification');
  let composer: string | undefined;
  if (identification) {
    const creators = findChildren(identification, 'creator');
    const compNode =
      creators.find((c) => c.attrs.type === 'composer') ?? creators[0];
    composer = compNode?.text.trim() || undefined;
  }

  // Part names from <part-list>
  const partNames = new Map<string, string>();
  const partList = findChild(root, 'part-list');
  if (partList) {
    for (const sp of findChildren(partList, 'score-part')) {
      const id = sp.attrs.id;
      const name = childText(sp, 'part-name') || childText(sp, 'part-abbreviation');
      if (id && name) {
        partNames.set(id, name);
      }
    }
  }

  // Gather parts (convert timewise to partwise structure if needed)
  let partNodes = findChildren(root, 'part');
  if (root.tag === 'score-timewise') {
    const byPart = new Map<string, XmlNode[]>();
    for (const measure of findChildren(root, 'measure')) {
      for (const p of findChildren(measure, 'part')) {
        const pid = p.attrs.id || 'P1';
        const list = byPart.get(pid) ?? [];
        list.push({
          tag: 'measure',
          attrs: measure.attrs,
          children: p.children,
          text: '',
        });
        byPart.set(pid, list);
      }
    }
    partNodes = Array.from(byPart.entries()).map(([id, measures]) => ({
      tag: 'part',
      attrs: { id },
      children: measures,
      text: '',
    }));
  }

  let globalBpm = 100;
  let globalTempoFound = false;
  let globalTimeSignature: TimeSignature = { beats: 4, beatType: 4 };
  let globalTimeFound = false;
  let globalKeyFifths = 0;
  let globalKeyFound = false;

  const tracks: SongTrack[] = [];

  for (let pIdx = 0; pIdx < partNodes.length; pIdx++) {
    const part = partNodes[pIdx];
    const partId = part.attrs.id || `P${pIdx + 1}`;
    const partName = partNames.get(partId) || `Parte ${pIdx + 1}`;

    let divisions = 1;
    let currentTs: TimeSignature = { ...globalTimeSignature };
    let partClef: ClefType | null = null;
    let primaryVoice: string | null = null;
    let measureStartBeat = 0;

    const notes: ScoreNote[] = [];
    const rests: ScoreRest[] = [];

    const measures = findChildren(part, 'measure');
    for (let mIdx = 0; mIdx < measures.length; mIdx++) {
      const measureNode = measures[mIdx];
      const measureNumber = mIdx + 1;

      if (!globalTempoFound) {
        const tempo = extractTempoFromMeasure(measureNode);
        if (tempo !== null) {
          globalBpm = tempo;
          globalTempoFound = true;
        }
      }

      let cursorInMeasure = 0;
      let lastNoteStartInMeasure = 0;

      for (const item of measureNode.children) {
        if (item.tag === 'attributes') {
          const divText = childText(item, 'divisions');
          if (divText) {
            const parsed = Number(divText);
            if (Number.isFinite(parsed) && parsed > 0) divisions = parsed;
          }

          const keyNode = findChild(item, 'key');
          const fifthsText = keyNode ? childText(keyNode, 'fifths') : undefined;
          if (fifthsText !== undefined && !globalKeyFound) {
            const parsed = Number(fifthsText);
            if (Number.isFinite(parsed) && parsed >= -7 && parsed <= 7) {
              globalKeyFifths = Math.round(parsed);
              globalKeyFound = true;
            }
          }

          const timeNode = findChild(item, 'time');
          if (timeNode) {
            const beats = Number(childText(timeNode, 'beats'));
            const beatType = Number(childText(timeNode, 'beat-type'));
            if (
              Number.isFinite(beats) &&
              beats > 0 &&
              Number.isFinite(beatType) &&
              beatType > 0
            ) {
              currentTs = { beats, beatType };
              if (!globalTimeFound) {
                globalTimeSignature = { beats, beatType };
                globalTimeFound = true;
              }
            }
          }

          if (!partClef) {
            const clefNode = findChild(item, 'clef');
            const sign = clefNode ? childText(clefNode, 'sign') : undefined;
            if (sign === 'F') partClef = 'bass';
            else if (sign === 'G') partClef = 'treble';
          }
          continue;
        }

        if (item.tag === 'backup') {
          const dur = Number(childText(item, 'duration') ?? 0);
          if (Number.isFinite(dur) && dur > 0) {
            cursorInMeasure = Math.max(0, cursorInMeasure - dur / divisions);
          }
          continue;
        }

        if (item.tag === 'forward') {
          const dur = Number(childText(item, 'duration') ?? 0);
          if (Number.isFinite(dur) && dur > 0) {
            cursorInMeasure += dur / divisions;
          }
          continue;
        }

        if (item.tag !== 'note') continue;

        // Skip grace notes (no metrical duration)
        if (findChild(item, 'grace')) continue;

        // Keep staff 1 (e.g. treble hand of grand-staff piano) when multi-staff
        const staffText = childText(item, 'staff');
        if (staffText && staffText !== '1') continue;

        const voiceText = childText(item, 'voice') || '1';
        if (primaryVoice === null) primaryVoice = voiceText;
        if (voiceText !== primaryVoice) continue;

        const isChord = Boolean(findChild(item, 'chord'));
        const durDivs = Number(childText(item, 'duration') ?? divisions);
        const durationBeats = Math.max(
          0.125,
          Number.isFinite(durDivs) && durDivs > 0 ? durDivs / divisions : 1,
        );

        const noteBeatInMeasure = isChord
          ? lastNoteStartInMeasure
          : cursorInMeasure;
        const startBeat = measureStartBeat + noteBeatInMeasure;

        const xmlType = childText(item, 'type');
        const hasDot = Boolean(findChild(item, 'dot'));
        const mapped = mapXmlDurationType(xmlType, durationBeats);
        const durationType = mapped.durationType;
        const dotted = hasDot || mapped.dotted;

        const isRest = Boolean(findChild(item, 'rest'));
        if (isRest) {
          if (!isChord) {
            rests.push({
              id: `r-${rests.length}`,
              measure: measureNumber,
              beatInMeasure: Number(noteBeatInMeasure.toFixed(4)),
              startBeat: Number(startBeat.toFixed(4)),
              durationBeats: Number(durationBeats.toFixed(4)),
              durationType,
              dotted,
            });
            cursorInMeasure += durationBeats;
          }
          continue;
        }

        const pitchNode = findChild(item, 'pitch');
        if (!pitchNode) {
          if (!isChord) cursorInMeasure += durationBeats;
          continue;
        }

        const rawStep = (childText(pitchNode, 'step') || '').toUpperCase() as NoteStep;
        if (!VALID_STEPS.has(rawStep)) {
          if (!isChord) cursorInMeasure += durationBeats;
          continue;
        }

        const rawAlter = Number(childText(pitchNode, 'alter') ?? 0);
        const alter: -1 | 0 | 1 =
          rawAlter > 0 ? 1 : rawAlter < 0 ? -1 : 0;
        const octave = Number(childText(pitchNode, 'octave') ?? 4);
        const midi = pitchToMidi(rawStep, alter, octave);

        const lyricNode = findChild(item, 'lyric');
        const lyric = lyricNode ? childText(lyricNode, 'text') : undefined;

        const ties = findChildren(item, 'tie');
        const hasTieStop = ties.some((t) => t.attrs.type === 'stop');
        const hasTieStart = ties.some((t) => t.attrs.type === 'start');

        if (isChord) {
          // Keep top melody note in chord
          const prev = notes[notes.length - 1];
          if (prev && midi > prev.midi) {
            prev.midi = midi;
            prev.step = rawStep;
            prev.alter = alter;
            prev.octave = octave;
            if (lyric && !prev.lyric) prev.lyric = lyric;
          }
          continue;
        }

        // Merge sustained tied notes of the same pitch into one continuous target note
        const prev = notes[notes.length - 1];
        if (hasTieStop && prev && prev.midi === midi && prev.tiedToNext) {
          prev.durationBeats = Number(
            (prev.durationBeats + durationBeats).toFixed(4),
          );
          prev.tiedToNext = hasTieStart;
          const mergedShape = quantizeDurationToType(prev.durationBeats);
          prev.durationType = mergedShape.durationType;
          prev.dotted = mergedShape.dotted;
        } else {
          notes.push({
            id: `n-${notes.length}`,
            index: notes.length,
            midi,
            step: rawStep,
            alter,
            octave,
            startBeat: Number(startBeat.toFixed(4)),
            durationBeats: Number(durationBeats.toFixed(4)),
            measure: measureNumber,
            beatInMeasure: Number(noteBeatInMeasure.toFixed(4)),
            durationType,
            dotted,
            lyric,
            tiedFromPrev: hasTieStop || undefined,
            tiedToNext: hasTieStart || undefined,
          });
        }

        lastNoteStartInMeasure = noteBeatInMeasure;
        cursorInMeasure += durationBeats;
      }

      const measureLen = Math.max(beatsPerMeasure(currentTs), cursorInMeasure);
      measureStartBeat += measureLen;
    }

    if (notes.length > 0) {
      const midis = notes.map((n) => n.midi);
      tracks.push({
        id: partId,
        name: partName,
        clef: partClef ?? inferClef(notes),
        notes,
        rests,
        minMidi: Math.min(...midis),
        maxMidi: Math.max(...midis),
      });
    }
  }

  if (tracks.length === 0) {
    throw new Error('Nenhuma nota melódica encontrada nesta partitura MusicXML.');
  }

  const totalMeasures = Math.max(
    1,
    ...tracks.flatMap((tr) => tr.notes.map((n) => n.measure)),
  );

  return {
    id: `mxml-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title,
    composer,
    sourceFormat: 'musicxml',
    fileName,
    bpm: globalBpm,
    timeSignature: globalTimeSignature,
    keySignatureFifths: globalKeyFifths,
    tracks,
    activeTrackId: tracks[0].id,
    totalMeasures,
    createdAt: Date.now(),
  };
}
