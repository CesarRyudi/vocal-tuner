/**
 * Dependency-free lightweight XML tree parser tailored for MusicXML and MXL
 * container files. Runs identically in browser and Node/Vitest environments.
 */
export interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

function decodeEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#([0-9]+);/g, (_, dec) =>
      String.fromCodePoint(parseInt(dec, 10)),
    )
    .replace(/&amp;/g, '&');
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(raw)) !== null) {
    attrs[match[1]] = decodeEntities(match[2] ?? match[3] ?? '');
  }
  return attrs;
}

export function parseXml(xmlText: string): XmlNode {
  const cleaned = xmlText
    .replace(/^\uFEFF/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[\s\S]*?(?:\[[\s\S]*?\]\s*)?>/gi, '');

  const root: XmlNode = { tag: '__root__', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];

  let pos = 0;
  const len = cleaned.length;

  while (pos < len) {
    const lt = cleaned.indexOf('<', pos);
    if (lt === -1) {
      const trailing = cleaned.slice(pos);
      if (trailing) {
        stack[stack.length - 1].text += decodeEntities(trailing);
      }
      break;
    }

    if (lt > pos) {
      const chunk = cleaned.slice(pos, lt);
      if (chunk) {
        stack[stack.length - 1].text += decodeEntities(chunk);
      }
    }

    // CDATA section
    if (cleaned.startsWith('<![CDATA[', lt)) {
      const cdataEnd = cleaned.indexOf(']]>', lt + 9);
      if (cdataEnd === -1) break;
      stack[stack.length - 1].text += cleaned.slice(lt + 9, cdataEnd);
      pos = cdataEnd + 3;
      continue;
    }

    // Find tag close while respecting quoted attributes
    let gt = lt + 1;
    let inQuote: string | null = null;
    while (gt < len) {
      const ch = cleaned[gt];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        break;
      }
      gt++;
    }
    if (gt >= len) break;

    const tagContent = cleaned.slice(lt + 1, gt).trim();
    pos = gt + 1;

    if (!tagContent || tagContent.startsWith('!')) {
      continue;
    }

    if (tagContent.startsWith('/')) {
      const closeName = tagContent.slice(1).trim();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === closeName) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const selfClosing = tagContent.endsWith('/');
    const body = selfClosing
      ? tagContent.slice(0, -1).trim()
      : tagContent;

    const spaceIdx = body.search(/\s/);
    const tag = spaceIdx === -1 ? body : body.slice(0, spaceIdx);
    const attrStr = spaceIdx === -1 ? '' : body.slice(spaceIdx + 1);

    const node: XmlNode = {
      tag,
      attrs: attrStr ? parseAttributes(attrStr) : {},
      children: [],
      text: '',
    };

    stack[stack.length - 1].children.push(node);
    if (!selfClosing) {
      stack.push(node);
    }
  }

  if (root.children.length === 0) {
    throw new Error('Arquivo XML vazio ou inválido.');
  }

  return root.children[0];
}

export function findChild(node: XmlNode, tag: string): XmlNode | undefined {
  return node.children.find((c) => c.tag === tag);
}

export function findChildren(node: XmlNode, tag: string): XmlNode[] {
  return node.children.filter((c) => c.tag === tag);
}

export function childText(node: XmlNode, tag: string): string | undefined {
  const child = findChild(node, tag);
  if (!child) return undefined;
  const trimmed = child.text.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
