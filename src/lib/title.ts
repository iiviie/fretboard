/** The tab's name, what the page shows first: "Wicked Game · chords · Fretboard". */
export function setTitle(...parts: (string | undefined | false)[]) {
  const title = [...parts.filter(Boolean), 'Fretboard'].join(' · ');
  if (document.title !== title) document.title = title;
}
