/**
 * For tests only: as bareRoot, for components that draw: a page of plain objects stands in for the browser's, enough
 * for React to put its elements in. `text` is what it says, `click` presses the link or button that begins with these
 * words (a link gives its address), `write` types into the field with this label.
 */
import { act, type ReactNode } from 'react';
import './bareRoot';

interface Node {
  nodeType: number;
  nodeName: string;
  childNodes: Node[];
  parentNode: Node | null;
  nodeValue?: string;
  attrs: Record<string, string>;
  [more: string]: unknown;
}

function pageOf() {
  const document: Record<string, unknown> = { nodeType: 9, addEventListener() {}, activeElement: null, documentElement: { style: {} } };
  const make = (nodeType: number, nodeName: string, nodeValue?: string): Node => {
    const n: Node = { nodeType, nodeName, tagName: nodeName, nodeValue, namespaceURI: 'http://www.w3.org/1999/xhtml', childNodes: [], parentNode: null, attrs: {}, style: {}, ownerDocument: document, addEventListener() {}, removeEventListener() {}, focus() {}, scrollIntoView() {} };
    const out = (c: Node) => {
      const at = c.parentNode?.childNodes.indexOf(c) ?? -1;
      if (at >= 0) c.parentNode!.childNodes.splice(at, 1);
      c.parentNode = null;
    };
    Object.assign(n, {
      appendChild: (c: Node) => (out(c), n.childNodes.push(c), (c.parentNode = n), c),
      insertBefore: (c: Node, b: Node) => (out(c), n.childNodes.splice(n.childNodes.indexOf(b), 0, c), (c.parentNode = n), c),
      removeChild: (c: Node) => (out(c), c),
      setAttribute: (k: string, v: unknown) => void (n.attrs[k] = String(v)),
      removeAttribute: (k: string) => void delete n.attrs[k],
      hasAttribute: (k: string) => k in n.attrs,
      getAttribute: (k: string) => n.attrs[k] ?? null,
    });
    Object.defineProperty(n, 'textContent', {
      get: () => said(n),
      set: (t: string) => void (n.childNodes = t ? [Object.assign(make(3, '#text', t), { parentNode: n })] : []),
    });
    Object.defineProperty(n, 'firstChild', { get: () => n.childNodes[0] ?? null });
    return n;
  };
  const said = (n: Node): string => (n.nodeType === 3 ? n.nodeValue! : n.childNodes.map(said).join(''));
  Object.assign(document, { createElement: (t: string) => make(1, t.toUpperCase()), createElementNS: (_: string, t: string) => make(1, t), createTextNode: (t: string) => make(3, '#text', t), defaultView: globalThis });
  return { root: make(1, 'DIV'), said };
}

export async function drawnRoot() {
  const { createRoot } = await import('react-dom/client');
  const { root: into, said } = pageOf();
  const root = createRoot(into as unknown as Element);
  const all = (n: Node = into): Node[] => [n, ...n.childNodes.flatMap(all)];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const props = (n: Node) => n[Object.keys(n).find((k) => k.startsWith('__reactProps'))!] as any;
  const event = (target: object = {}) => ({ preventDefault() {}, stopPropagation() {}, target, currentTarget: target });
  const settle = (ms = 0) => act(async () => void (await new Promise((ok) => setTimeout(ok, ms))));
  return {
    show: (what: ReactNode) => act(async () => void root.render(what)),
    settle,
    /** Its words, one piece per text, a space between. */
    text: () => all().filter((n) => n.nodeType === 3).map((n) => n.nodeValue).join(' ').replace(/\s+/g, ' '),
    links: () => all().filter((n) => n.nodeName === 'A').map((n) => [said(n), n.attrs.href]),
    async click(words: string): Promise<string | void> {
      const n = all().find((x) => (x.nodeName === 'A' || x.nodeName === 'BUTTON') && said(x).startsWith(words));
      if (!n) throw new Error(`nothing to press says “${words}”`);
      if (n.nodeName === 'A') return n.attrs.href;
      if (props(n).disabled) throw new Error(`“${words}” can’t be pressed`);
      await act(async () => void (props(n).onClick ? props(n).onClick(event()) : props(all().find((x) => x.nodeName === 'FORM')!).onSubmit(event())));
      await settle();
    },
    async write(label: string, value: string) {
      const row = all().find((x) => x.nodeName === 'LABEL' && said(x).startsWith(label));
      const n = row && all(row).find((x) => x.nodeName === 'INPUT');
      if (!n) throw new Error(`no field says “${label}”`);
      await act(async () => props(n).onChange(event({ value })));
    },
    field: (label: string): string | undefined => {
      const row = all().find((x) => x.nodeName === 'LABEL' && said(x).startsWith(label));
      const n = row && all(row).find((x) => x.nodeName === 'INPUT');
      return n && (props(n).value as string);
    },
    close: () => act(async () => root.unmount()),
  };
}
