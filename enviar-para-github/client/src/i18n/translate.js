// Motor de tradução: funções puras (sem React e sem navegador), fáceis de testar.

/** { home: { title: "…" } } -> { "home.title": "…" } */
export function flatten(messages, prefix = '') {
  const out = {};
  for (const [key, value] of Object.entries(messages)) {
    if (value && typeof value === 'object') Object.assign(out, flatten(value, `${prefix}${key}.`));
    else out[prefix + key] = value;
  }
  return out;
}

const interpolate = (text, vars) => text.replace(/\{(\w+)\}/g, (whole, name) => vars[name] ?? whole);

/**
 * Cria o `t` de um idioma: t('lobby.players', { count: 3 }).
 * - {variável} é trocada pelo valor recebido;
 * - com `count`, usa a forma certa da chave: `chave_one`, `chave_other`…;
 * - texto que faltar neste idioma vem de `fallback`; se nem lá existir, aparece a chave.
 */
export function createTranslator({ lang, messages, fallback = {}, plural }) {
  const own = flatten(messages);
  const spare = flatten(fallback);
  const rules = plural ? null : new Intl.PluralRules(lang);
  const formOf = plural ?? ((n) => rules.select(n));

  const find = (key, vars) => {
    const candidates = typeof vars?.count === 'number' ? [`${key}_${formOf(vars.count)}`, `${key}_other`, key] : [key];
    for (const source of [own, spare]) {
      for (const candidate of candidates) if (candidate in source) return source[candidate];
    }
    return undefined;
  };

  const t = (key, vars = {}) => {
    const text = find(key, vars);
    return text === undefined ? key : interpolate(text, vars);
  };
  t.has = (key) => find(key) !== undefined || find(key, { count: 2 }) !== undefined;
  t.lang = lang;
  return t;
}

/** "Votou em <b>Ana</b>." -> ["Votou em ", { tag: "b", text: "Ana" }, "."] */
export function splitTags(text) {
  const parts = [];
  let last = 0;
  for (const m of text.matchAll(/<(\w+)>(.*?)<\/\1>/g)) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push({ tag: m[1], text: m[2] });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/**
 * Idioma na primeira vez que o jogo abre:
 * 1. o que a pessoa já escolheu neste aparelho;
 * 2. português, se ela já jogava antes de existir a escolha de idioma;
 * 3. o primeiro idioma do navegador que o jogo tiver; senão, inglês.
 */
export function pickLanguage({ saved, returning = false, browser = [], codes, base }) {
  if (codes.includes(saved)) return saved;
  if (returning) return base;
  for (const wanted of browser) {
    const short = String(wanted).toLowerCase().split('-')[0];
    const match = codes.find((code) => code.toLowerCase().split('-')[0] === short);
    if (match) return match;
  }
  return codes.includes('en') ? 'en' : base;
}
