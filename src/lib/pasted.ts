/**
 * A tab pasted where a song's name goes: several lines are no search. They are handed to the page that
 * adds a tab (#/add), in memory only.
 */
import { sheetView, songFromText } from './song';

/** Is this a tab, not something to search for? Music in it, or simply many lines (that page says what is wrong with them). */
export function isPastedTab(text: string): boolean {
  const lines = text.split(/\r\n?|\n/).filter((l) => l.trim()).length;
  return lines >= 4 || (lines >= 2 && sheetView(songFromText({ id: '0', title: '', artist: '', text }).sections) !== null);
}

let handed: string | null = null;
const subs = new Set<() => void>();
export function handText(text: string) {
  handed = text;
  subs.forEach((f) => f());
}
/** What was handed over, once. */
export function takeText(): string | null {
  const t = handed;
  handed = null;
  return t;
}
export function onHanded(f: () => void): () => void {
  subs.add(f);
  return () => void subs.delete(f);
}

/** For a search field's onPaste: true when the text went to the other page. */
export function pasteTab(e: { clipboardData: DataTransfer; preventDefault(): void }): boolean {
  const text = e.clipboardData.getData('text/plain');
  if (!isPastedTab(text)) return false;
  e.preventDefault();
  handText(text);
  return true;
}
