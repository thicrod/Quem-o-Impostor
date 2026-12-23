// Idiomas do jogo. Cada jogador escolhe o seu (fica salvo no aparelho) e isso não
// muda nada para os outros.
//
// Para acrescentar um idioma:
//   1. copie locales/en.json, traduza e importe aqui embaixo;
//   2. acrescente uma linha em LANGUAGES;
//   3. crie server/src/words.<código>.json com as palavras traduzidas (sem ele o jogo
//      funciona, mas a palavra secreta aparece em português).
// `npm test` confere se não faltou nenhum texto.

import ptBR from './locales/pt-BR.json';
import en from './locales/en.json';
import { createTranslator } from './translate.js';

const oneOrMany = (n) => (n === 1 ? 'one' : 'other'); // "0 votos", "1 voto", "2 votos"

export const LANGUAGES = [
  { code: 'pt-BR', short: 'PT', name: 'Português', flag: '🇧🇷', messages: ptBR, plural: oneOrMany },
  { code: 'en', short: 'EN', name: 'English', flag: '🇺🇸', messages: en, plural: oneOrMany },
];

export const BASE_LANGUAGE = 'pt-BR';

const translators = Object.fromEntries(LANGUAGES.map(({ code, messages, plural }) => [
  code, createTranslator({ lang: code, messages, fallback: ptBR, plural }),
]));

export const translatorFor = (code) => translators[code] ?? translators[BASE_LANGUAGE];

/** Resposta `{ ok: false, code, params }` do servidor -> frase no idioma do `t`. */
export function errorText(t, { code, params = {} } = {}) {
  const detailed = `errors.${code}_${params.detail}`;
  if (params.detail && t.has(detailed)) return t(detailed, params);
  return t.has(`errors.${code}`) ? t(`errors.${code}`, params) : t('errors.UNKNOWN');
}

/** Nome de um tema no idioma do `t` (temas sem tradução aparecem em português). */
export const themeName = (theme, t) => theme.labels[t.lang] ?? theme.labels[BASE_LANGUAGE];
