/** Forme comparable d'un texte, la même pour toutes les recherches : sans accents, en minuscules, ligatures et apostrophes ramenées au clavier. */
export const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/[’‘]/g, "'");
