/** Written before a letter in a shortcut hint: `${MOD}K`. */
export const MOD = typeof navigator === 'undefined' || /Mac|iP(hone|ad|od)/.test(navigator.platform) ? '⌘' : 'Ctrl+';

/**
 * Below 24 px, Apple systems leave 4 px of blank after an emoji: taken back as letter spacing, the emoji sits in the
 * middle of its box, in line with the icons around it.
 */
export const emojiSpacing = (size: number) => (MOD === '⌘' && size < 24 ? -4 : undefined);

type Key = Pick<KeyboardEvent, 'isComposing' | 'keyCode'>;
/**
 * Input methods (Japanese, Chinese) use Enter, Escape and arrows to compose. Safari ends the composition before the
 * key: only code 229 tells.
 */
export function isComposing(e: Key | { nativeEvent: Key }) {
  const key = 'nativeEvent' in e ? e.nativeEvent : e;
  return key.isComposing || key.keyCode === 229;
}
