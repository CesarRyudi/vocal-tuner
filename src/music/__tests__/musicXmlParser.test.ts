import { describe, expect, it } from 'vitest';
import { importMusicBytes } from '../importSong';
import { parseMusicXml } from '../musicXmlParser';

const SAMPLE_MUSICXML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="3.1">
  <work>
    <work-title>Estudo em Sol Maior</work-title>
  </work>
  <identification>
    <creator type="composer">J. S. Exemplo</creator>
  </identification>
  <part-list>
    <score-part id="P1">
      <part-name>Soprano</part-name>
    </score-part>
    <score-part id="P2">
      <part-name>Violoncelo</part-name>
    </score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>2</divisions>
        <key><fifths>1</fifths></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction>
        <sound tempo="88"/>
      </direction>
      <note>
        <pitch><step>G</step><octave>4</octave></pitch>
        <duration>2</duration>
        <voice>1</voice>
        <type>quarter</type>
        <lyric><text>Sol</text></lyric>
      </note>
      <note>
        <pitch><step>F</step><alter>1</alter><octave>4</octave></pitch>
        <duration>2</duration>
        <voice>1</voice>
        <type>quarter</type>
        <tie type="start"/>
        <lyric><text>Fá</text></lyric>
      </note>
      <note>
        <pitch><step>F</step><alter>1</alter><octave>4</octave></pitch>
        <duration>2</duration>
        <voice>1</voice>
        <type>quarter</type>
        <tie type="stop"/>
      </note>
      <note>
        <rest/>
        <duration>2</duration>
        <voice>1</voice>
        <type>quarter</type>
      </note>
    </measure>
  </part>
  <part id="P2">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <clef><sign>F</sign><line>4</line></clef>
      </attributes>
      <note>
        <pitch><step>G</step><octave>2</octave></pitch>
        <duration>4</duration>
        <voice>1</voice>
        <type>whole</type>
      </note>
    </measure>
  </part>
</score-partwise>`;

/** Builds a minimal uncompressed (STORE method 0) ZIP archive representing an .mxl file. */
function buildStoredMxl(entries: Array<{ name: string; content: string }>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: number[] = [];
  const centralParts: number[] = [];
  let offset = 0;

  const u16 = (v: number) => [v & 0xff, (v >> 8) & 0xff];
  const u32 = (v: number) => [
    v & 0xff,
    (v >> 8) & 0xff,
    (v >> 16) & 0xff,
    (v >>> 24) & 0xff,
  ];

  for (const entry of entries) {
    const nameBytes = Array.from(encoder.encode(entry.name));
    const dataBytes = Array.from(encoder.encode(entry.content));

    const localHeader = [
      ...u32(0x04034b50),
      ...u16(20),
      ...u16(0),
      ...u16(0), // method 0 = STORE
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(dataBytes.length),
      ...u32(dataBytes.length),
      ...u16(nameBytes.length),
      ...u16(0),
      ...nameBytes,
      ...dataBytes,
    ];

    const centralHeader = [
      ...u32(0x02014b50),
      ...u16(20),
      ...u16(20),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(dataBytes.length),
      ...u32(dataBytes.length),
      ...u16(nameBytes.length),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(offset),
      ...nameBytes,
    ];

    localParts.push(...localHeader);
    centralParts.push(...centralHeader);
    offset += localHeader.length;
  }

  const eocd = [
    ...u32(0x06054b50),
    ...u16(0),
    ...u16(0),
    ...u16(entries.length),
    ...u16(entries.length),
    ...u32(centralParts.length),
    ...u32(offset),
    ...u16(0),
  ];

  return new Uint8Array([...localParts, ...centralParts, ...eocd]);
}

describe('parseMusicXml & MXL import', () => {
  it('parses metadata, multi-part clefs, ties, rests, lyrics, and key/time signatures', () => {
    const song = parseMusicXml(SAMPLE_MUSICXML, 'estudo.musicxml');

    expect(song.sourceFormat).toBe('musicxml');
    expect(song.title).toBe('Estudo em Sol Maior');
    expect(song.composer).toBe('J. S. Exemplo');
    expect(song.bpm).toBe(88);
    expect(song.keySignatureFifths).toBe(1);
    expect(song.timeSignature).toEqual({ beats: 4, beatType: 4 });
    expect(song.tracks).toHaveLength(2);

    const soprano = song.tracks[0];
    expect(soprano.name).toBe('Soprano');
    expect(soprano.clef).toBe('treble');
    // Two tied F#4 quarters merged into one half-note target
    expect(soprano.notes).toHaveLength(2);
    expect(soprano.notes[0]).toMatchObject({
      midi: 67,
      step: 'G',
      alter: 0,
      octave: 4,
      durationBeats: 1,
      lyric: 'Sol',
    });
    expect(soprano.notes[1]).toMatchObject({
      midi: 66,
      step: 'F',
      alter: 1,
      octave: 4,
      durationBeats: 2,
      durationType: 'half',
      lyric: 'Fá',
    });
    expect(soprano.rests).toHaveLength(1);
    expect(soprano.rests[0].durationType).toBe('quarter');

    const cello = song.tracks[1];
    expect(cello.name).toBe('Violoncelo');
    expect(cello.clef).toBe('bass');
    expect(cello.notes[0].midi).toBe(43); // G2
  });

  it('extracts and parses compressed .mxl archives via META-INF/container.xml', async () => {
    const mxlBytes = buildStoredMxl([
      {
        name: 'META-INF/container.xml',
        content: `<?xml version="1.0"?><container><rootfiles><rootfile full-path="score.musicxml"/></rootfiles></container>`,
      },
      {
        name: 'score.musicxml',
        content: SAMPLE_MUSICXML,
      },
    ]);

    const song = await importMusicBytes(mxlBytes, 'estudo.mxl');
    expect(song.sourceFormat).toBe('musicxml');
    expect(song.title).toBe('Estudo em Sol Maior');
    expect(song.tracks).toHaveLength(2);
  });
});
