// Preferências pessoais (ficam só neste aparelho): idioma, cores, música,
// vibração, tutorial visto. O som dos efeitos continua em sound.js.

import { useSyncExternalStore } from 'react';
import { BASE_LANGUAGE, LANGUAGES, translatorFor } from '../i18n/index.js';
import { pickLanguage } from '../i18n/translate.js';
import { local } from './storage.js';

// O nome de cada um está nos arquivos de idioma (prefs.neon, prefs.sunset…).
export const THEMES = [
  { key: 'neon', colors: ['#ff3d8b', '#14c8f0', '#0d0927'] },
  { key: 'sunset', colors: ['#ff6a3d', '#ff5fa2', '#1f0b1c'] },
  { key: 'ocean', colors: ['#14b8a6', '#4f96ff', '#06142b'] },
  { key: 'galaxy', colors: ['#8b5cf6', '#f472b6', '#080822'] },
  { key: 'hacker', colors: ['#16a34a', '#a3e635', '#041008'] },
  { key: 'vampire', colors: ['#e11d48', '#d4d4d8', '#130709'] },
];

const KEY = 'impostor:prefs';
const DEFAULTS = { theme: 'neon', music: false, vibration: true, onboarded: false };

const saved = local.get(KEY, null);
let prefs = {
  ...DEFAULTS,
  ...saved,
  lang: pickLanguage({
    saved: saved?.lang,
    returning: Boolean(saved), // já jogava antes de existir a escolha: continua em português
    browser: typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language],
    codes: LANGUAGES.map((l) => l.code),
    base: BASE_LANGUAGE,
  }),
};
if (!THEMES.some((t) => t.key === prefs.theme)) prefs.theme = 'neon';
const listeners = new Set();

function applyTheme(theme) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'neon') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);
  const bg = THEMES.find((t) => t.key === theme)?.colors[2];
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg || '#0d0927');
}
applyTheme(prefs.theme);

/** Idioma da página (leitores de tela, corretor) e título da aba. */
function applyLanguage(lang) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  document.title = translatorFor(lang)('app.name');
}
applyLanguage(prefs.lang);

export const getPrefs = () => prefs;

export function setPref(key, value) {
  prefs = { ...prefs, [key]: value };
  local.set(KEY, prefs);
  if (key === 'theme') applyTheme(value);
  if (key === 'lang') applyLanguage(value);
  listeners.forEach((fn) => fn());
}

function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export { subscribe as onPrefsChange };

/** Hook: lê as preferências e re-renderiza quando mudam. */
export function usePrefs() {
  return useSyncExternalStore(subscribe, getPrefs);
}
