/** Une unité pour une unité : les positions trouvées dans le texte plié valent dans le texte d'origine. */
export const fold = (s: string) =>
  s
    .split('')
    .map((c) => (c === '’' ? "'" : (c.normalize('NFD')[0].toLowerCase()[0] ?? c)))
    .join('');

/** Découpe un texte autour des mots cherchés, sans tenir compte des accents ni de la casse. */
export function highlight(text: string, query: string): { text: string; hit: boolean }[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const folded = fold(text);
  const marked = new Uint8Array(text.length);
  for (const w of words) for (let i = folded.indexOf(w); i >= 0; i = folded.indexOf(w, i + w.length)) marked.fill(1, i, i + w.length);
  const parts: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; ) {
    let end = i + 1;
    while (end < text.length && marked[end] === marked[i]) end++;
    parts.push({ text: text.slice(i, end), hit: marked[i] === 1 });
    i = end;
  }
  return parts;
}
