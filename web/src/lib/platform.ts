/** Written before a letter in a shortcut hint: `${MOD}K`. */
export const MOD = typeof navigator === 'undefined' || /Mac|iP(hone|ad|od)/.test(navigator.platform) ? '⌘' : 'Ctrl+';
