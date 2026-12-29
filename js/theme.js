// Apparence : mode (auto, clair, sombre) et couleur (bleu, noir, rose), propres à chaque appareil.
import { local } from './store.js';
import { icon } from './icons.js';

export const ACCENTS = [
  ['bleu', 'Bleu', '#2f45ff'],
  ['noir', 'Noir', '#10131c'],
  ['rose', 'Rose', '#d6246e'],
];
export const MODES = [
  ['auto', 'Auto', 'monitor'],
  ['light', 'Clair', 'sun'],
  ['dark', 'Sombre', 'moon'],
];

export const getTheme = () => local.get('theme', 'auto');
export const getAccent = () => (ACCENTS.some(([k]) => k === local.get('accent')) ? local.get('accent') : 'bleu');

export function applyTheme(mode = getTheme(), accent = getAccent()) {
  const root = document.documentElement;
  if (mode === 'auto') delete root.dataset.theme; else root.dataset.theme = mode;
  if (accent === 'bleu') delete root.dataset.accent; else root.dataset.accent = accent;
  const dark = mode === 'dark' || (mode === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]').content = dark ? '#0d0f16' : '#ffffff';
}

export function setTheme(mode) { local.set('theme', mode); applyTheme(); }
export function setAccent(accent) { local.set('accent', accent); applyTheme(); }

// Choix de la couleur et du mode, utilisés dans les réglages et dans le tutoriel.
export function appearancePicker() {
  const mode = getTheme();
  const accent = getAccent();
  return `
    <div class="accents" role="radiogroup" aria-label="Couleur de l'application">${ACCENTS.map(([k, label, c]) => `
      <button class="accent-pick ${accent === k ? 'on' : ''}" role="radio" aria-checked="${accent === k}" data-action="set-accent" data-key="${k}" style="--sw:${c}"><i></i>${label}</button>`).join('')}
    </div>
    <div class="segmented wide" role="radiogroup" aria-label="Mode clair ou sombre">${MODES.map(([k, label, ic]) => `
      <button class="${mode === k ? 'on' : ''}" role="radio" aria-checked="${mode === k}" data-action="set-theme" data-key="${k}">${icon(ic)}${label}</button>`).join('')}
    </div>`;
}
