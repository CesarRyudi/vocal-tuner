import { parseMidi } from './midiParser';
import { parseMusicXml } from './musicXmlParser';
import { extractMusicXmlFromMxl } from './mxlUnzip';
import type { Song } from './types';

function isMidiHeader(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x4d &&
    bytes[1] === 0x54 &&
    bytes[2] === 0x68 &&
    bytes[3] === 0x64
  );
}

function isZipHeader(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05)
  );
}

export async function importMusicBytes(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string,
): Promise<Song> {
  const bytes =
    buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const lower = fileName.toLowerCase();

  if (isMidiHeader(bytes) || lower.endsWith('.mid') || lower.endsWith('.midi')) {
    return parseMidi(bytes, fileName);
  }

  if (isZipHeader(bytes) || lower.endsWith('.mxl')) {
    const xmlText = await extractMusicXmlFromMxl(bytes);
    return parseMusicXml(xmlText, fileName);
  }

  if (lower.endsWith('.musicxml') || lower.endsWith('.xml')) {
    const xmlText = new TextDecoder('utf-8').decode(bytes);
    return parseMusicXml(xmlText, fileName);
  }

  // Fallback inspection by text prefix
  const preview = new TextDecoder('utf-8').decode(bytes.subarray(0, 200)).trim();
  if (preview.startsWith('<')) {
    const xmlText = new TextDecoder('utf-8').decode(bytes);
    return parseMusicXml(xmlText, fileName);
  }

  throw new Error(
    'Formato não suportado. Envie um arquivo MIDI (.mid, .midi) ou MusicXML (.musicxml, .xml, .mxl).',
  );
}

export async function importMusicFile(file: File): Promise<Song> {
  const buffer = await file.arrayBuffer();
  return importMusicBytes(buffer, file.name);
}
