import { fold } from '../../../lib/fold.ts';

export const words = (q: string) => fold(q).split(/\s+/).filter(Boolean).slice(0, 8);

export const matches = (text: string, terms: string[]) => {
  const folded = fold(text);
  return terms.every((t) => folded.includes(t));
};

/** Lettres et chiffres seuls : une marque ou un échappement markdown n'y coupe plus un mot. */
export const bare = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, '');

/** Passage autour du premier terme trouvé, sur une ligne et sans les marques de mise en forme. */
export function excerpt(text: string, terms: string[], size = 160): string {
  const line = text.replace(/\*\*|`|^\s*(#{1,6}|>)\s/gm, '').replace(/\s+/g, ' ').trim().normalize('NFC');
  const folded = fold(line);
  const hits = terms.map((t) => folded.indexOf(t)).filter((i) => i >= 0);
  // Peu de texte avant le terme : sur un téléphone, la ligne n'en montre qu'une quarantaine de caractères.
  let start = Math.max(0, (hits.length ? Math.min(...hits) : 0) - 24);
  // Recule au début du mot pour ne pas ouvrir l'extrait au milieu.
  if (start) start = line.lastIndexOf(' ', start) + 1;
  const cut = line.slice(start, start + size);
  return `${start ? '…' : ''}${cut}${start + size < line.length ? '…' : ''}`;
}
