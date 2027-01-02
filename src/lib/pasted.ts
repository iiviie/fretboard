/**
 * A tab pasted where a song's name goes, or a file dropped on a page that isn't the one that adds tabs:
 * several lines are no search, and a file is no page to open. They are handed to that page (#/add), in
 * memory only.
 */
import { sheetView, songFromText } from './song';

/** Is this a tab, not something to search for? Music in it, or simply many lines (that page says what is wrong with them). */
export function isPastedTab(text: string): boolean {
  const lines = text.split(/\r\n?|\n/).filter((l) => l.trim()).length;
  return lines >= 4 || (lines >= 2 && text.length < 10_000 && sheetView(songFromText({ id: '0', title: '', artist: '', text }).sections) !== null);
}

let handed: string | File | null = null;
const subs = new Set<() => void>();
export function hand(tab: string | File) {
  handed = tab;
  subs.forEach((f) => f());
}
/** What was handed over, once. */
export function takeHanded(): string | File | null {
  const t = handed;
  handed = null;
  return t;
}
export function onHanded(f: () => void): () => void {
  subs.add(f);
  return () => void subs.delete(f);
}

/** The same for sound files, on their way to the page that has them heard (#/hear). */
let sound: File[] = [];
export function handSound(files: File[]) {
  sound = [...sound, ...files];
  subs.forEach((f) => f());
}
export const takeSound = (): File[] => sound.splice(0);

/** For a search field's onPaste: true when the text went to the other page. */
export function pasteTab(e: { clipboardData: DataTransfer; preventDefault(): void }): boolean {
  const text = e.clipboardData.getData('text/plain');
  if (!isPastedTab(text)) return false;
  e.preventDefault();
  hand(text);
  return true;
}

const AUDIO = /\.(mp3|m4a|m4b|aac|wav|flac|ogg|oga|opus|webm|mp4|m4v|mov|mkv|mka|aiff?|caf|wma|amr|3gp)$/i;
/** Sound, by its type or by its name (a browser has no type for some). */
export const isAudio = (f: { name: string; type: string }) => /^(audio|video)\//.test(f.type) || AUDIO.test(f.name);

/**
 * What dropping a file on a song's page does. Only sound, on the page of a song in the catalog, is sent to
 * the server (its recording); anything else is read as a tab in this browser, and so is every file dropped
 * on the page of a tab the visitor added.
 */
export const dropDoes = (f: { name: string; type: string }, page: { own: boolean; catalog: boolean }): 'recording' | 'tab' => (!page.own && page.catalog && isAudio(f) ? 'recording' : 'tab');
