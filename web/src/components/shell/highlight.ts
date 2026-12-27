import { fold } from '../../lib/fold.ts';

/** Cuts a text around the words searched for, whatever their accents and case. */
export function highlight(text: string, query: string): { text: string; hit: boolean }[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  // Folding changes lengths ("œ" becomes "oe"): `at` gives, for each folded unit, the character it comes from.
  let folded = '';
  const at: { start: number; end: number }[] = [];
  let start = 0;
  for (const c of text) {
    const one = fold(c);
    folded += one;
    for (let n = 0; n < one.length; n++) at.push({ start, end: start + c.length });
    start += c.length;
  }
  const marked = new Uint8Array(text.length);
  for (const w of words)
    for (let i = folded.indexOf(w); i >= 0; i = folded.indexOf(w, i + w.length))
      for (const { start, end } of at.slice(i, i + w.length)) marked.fill(1, start, end);
  const parts: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; ) {
    let end = i + 1;
    while (end < text.length && marked[end] === marked[i]) end++;
    parts.push({ text: text.slice(i, end), hit: marked[i] === 1 });
    i = end;
  }
  return parts;
}
