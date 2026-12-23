// Ponte entre as traduções e o React: o idioma é uma preferência do aparelho
// (lib/prefs.js) e trocar de idioma redesenha a tela na hora.

import { getPrefs, usePrefs } from '../lib/prefs.js';
import { translatorFor } from './index.js';
import { splitTags } from './translate.js';

/** `t` no idioma escolhido por quem está neste aparelho. */
export function useI18n() {
  const { lang } = usePrefs();
  return { t: translatorFor(lang), lang };
}

/** O mesmo `t`, para código fora de componentes (avisos, imagem, compartilhar). */
export const currentT = () => translatorFor(getPrefs().lang);

/** Texto com trechos em destaque (<b>…</b> no arquivo de idioma). */
export function Rich({ k, vars, strong = 'text-white' }) {
  const { t } = useI18n();
  return splitTags(t(k, vars)).map((part, i) => (
    typeof part === 'string' ? part : <b key={i} className={strong}>{part.text}</b>
  ));
}
