import { parseXml } from './xmlLite';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_FILE_SIGNATURE = 0x04034b50;

interface ZipEntry {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  localHeaderOffset: number;
}

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error(
      'Este navegador não suporta descompressão de arquivos .mxl. Exporte em .musicxml ou .mid.',
    );
  }
  const stream = new Blob([new Uint8Array(compressed)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

function readEntries(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');

  // Locate End of Central Directory (EOCD) scanning backwards
  const minOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === EOCD_SIGNATURE) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Arquivo .mxl inválido (cabeçalho ZIP não encontrado).');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  let offset = view.getUint32(eocdOffset + 16, true);
  const entries: ZipEntry[] = [];

  for (let i = 0; i < totalEntries; i++) {
    if (offset + 46 > bytes.length) break;
    if (view.getUint32(offset, true) !== CENTRAL_DIR_SIGNATURE) break;

    const compressionMethod = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);

    const nameBytes = bytes.subarray(offset + 46, offset + 46 + nameLen);
    const name = decoder.decode(nameBytes);

    entries.push({
      name,
      compressionMethod,
      compressedSize,
      localHeaderOffset,
    });

    offset += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

async function extractEntry(
  bytes: Uint8Array,
  entry: ZipEntry,
): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lh = entry.localHeaderOffset;
  if (lh + 30 > bytes.length || view.getUint32(lh, true) !== LOCAL_FILE_SIGNATURE) {
    throw new Error(`Entrada corrompida no arquivo .mxl: ${entry.name}`);
  }
  const nameLen = view.getUint16(lh + 26, true);
  const extraLen = view.getUint16(lh + 28, true);
  const dataStart = lh + 30 + nameLen + extraLen;
  const raw = bytes.subarray(dataStart, dataStart + entry.compressedSize);

  if (entry.compressionMethod === 0) {
    return raw;
  }
  if (entry.compressionMethod === 8) {
    return inflateRaw(raw);
  }
  throw new Error(
    `Método de compressão ZIP não suportado (${entry.compressionMethod}) em ${entry.name}.`,
  );
}

function findRootFilePath(containerXml: string): string | null {
  try {
    const doc = parseXml(containerXml);
    const queue = [doc];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur.tag === 'rootfile' && cur.attrs['full-path']) {
        return cur.attrs['full-path'];
      }
      queue.push(...cur.children);
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Extracts the root MusicXML text document from a compressed .mxl (ZIP) archive.
 */
export async function extractMusicXmlFromMxl(
  buffer: ArrayBuffer | Uint8Array,
): Promise<string> {
  const bytes =
    buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const entries = readEntries(bytes);
  const decoder = new TextDecoder('utf-8');

  let targetPath: string | null = null;
  const containerEntry = entries.find(
    (e) => e.name.toLowerCase() === 'meta-inf/container.xml',
  );
  if (containerEntry) {
    const containerBytes = await extractEntry(bytes, containerEntry);
    targetPath = findRootFilePath(decoder.decode(containerBytes));
  }

  const scoreEntry =
    (targetPath && entries.find((e) => e.name === targetPath)) ||
    entries.find(
      (e) =>
        !e.name.toLowerCase().startsWith('meta-inf/') &&
        (e.name.toLowerCase().endsWith('.musicxml') ||
          e.name.toLowerCase().endsWith('.xml')),
    );

  if (!scoreEntry) {
    throw new Error('Nenhuma partitura XML encontrada dentro do arquivo .mxl.');
  }

  const scoreBytes = await extractEntry(bytes, scoreEntry);
  return decoder.decode(scoreBytes);
}
