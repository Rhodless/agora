import { TAG_CLASS } from './colors';

/**
 * Who did something. `you`: nobody signs in here, so it can only be the reader. `nobody`: it was done before people
 * signed in.
 */
export interface Author {
  who: 'you' | 'nobody' | 'person';
  id: string;
  name: string;
}

/** "Ada Lovelace" is AL, "ada" is A. */
export function initials(name: string): string {
  const words = name.match(/[\p{L}\p{N}]\S*/gu) ?? ['?'];
  const ends = words.length > 1 ? [words[0]!, words.at(-1)!] : [words[0]!];
  return ends.map((word) => [...word][0]!.toUpperCase()).join('');
}

const TILES = [
  TAG_CLASS.blue,
  TAG_CLASS.green,
  TAG_CLASS.yellow,
  TAG_CLASS.red,
  'bg-tag-orange text-tag-orange-ink',
  'bg-tag-purple text-tag-purple-ink',
  'bg-tag-pink text-tag-pink-ink',
  'bg-tag-brown text-tag-brown-ink',
];

/** The colour of someone, always the same: it comes from the id, and a new name does not change it. */
export function tile(id: string): string {
  let hash = 0;
  for (const c of id) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return TILES[hash % TILES.length]!;
}
