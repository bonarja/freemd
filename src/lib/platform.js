// Único lugar con el sesgo Mac/no-Mac de los atajos (⌘ vs Ctrl+).
// navigator.platform está deprecado pero sigue siendo lo más simple y está
// disponible en todos los navegadores; caemos a userAgent si falta.
const platform =
  typeof navigator !== 'undefined' ? navigator.platform || navigator.userAgent : 'Mac';

export const isMac = /mac|iphone|ipad|ipod/i.test(platform);

export const searchShortcut = isMac ? '⌘K' : 'Ctrl+K';
