/**
 * A small XML reader for the files people keep tabs in (MusicXML, a Guitar Pro file's insides): elements,
 * their attributes and their text. No DOM, so the tests and a worker read what a page reads. Entities a
 * file defines for itself are not expanded.
 */
export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  kids: XmlNode[];
  text: string;
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) =>
  s.includes('&')
    ? s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (all, e: string) => {
        if (e[0] !== '#') return NAMED[e.toLowerCase()];
        const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
        return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
      })
    : s;

const TOKEN =
  /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\]\s*)?>|<\/([^\s<>/=]+)\s*>|<([^\s<>/=!?]+)((?:\s+[^\s<>/=]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/y;
const ATTR = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

const node = (name: string): XmlNode => ({ name, attrs: {}, kids: [], text: '' });

/** The document's root element. Throws on what isn't well-formed XML. */
export function parseXml(src: string): XmlNode {
  const root = node('');
  const stack = [root];
  const text = src.replace(/^\uFEFF/, '');
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const m = TOKEN.exec(text);
    if (!m) throw new Error('not XML');
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) {
      if (stack.length < 2 || top.name !== m[2]) throw new Error('not XML');
      stack.pop();
    } else if (m[3]) {
      const n = node(m[3]);
      for (const a of m[4].matchAll(ATTR)) n.attrs[a[1]] = decode(a[2] ?? a[3]);
      top.kids.push(n);
      if (!m[5]) stack.push(n);
    } else if (m[6] !== undefined && stack.length > 1) top.text += decode(m[6]);
  }
  if (stack.length !== 1 || root.kids.length !== 1) throw new Error('not XML');
  return root.kids[0];
}

/** The first child of this name, or of a path of names. */
export function kid(n: XmlNode | undefined, ...path: string[]): XmlNode | undefined {
  let at = n;
  for (const name of path) at = at?.kids.find((k) => k.name === name);
  return at;
}
export const kidsOf = (n: XmlNode | undefined, name: string): XmlNode[] => n?.kids.filter((k) => k.name === name) ?? [];
/** A child's text, trimmed; '' when there is none. */
export const textOf = (n: XmlNode | undefined, ...path: string[]): string => kid(n, ...path)?.text.trim() ?? '';
