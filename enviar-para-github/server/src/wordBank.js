// Carrega e valida o banco de palavras.
//
// - words.json      = o banco original, em português. Pode ser editado livremente.
// - words.<xx>.json = as mesmas palavras em outro idioma (hoje: words.en.json).
//   Para um idioma novo basta criar o arquivo: o servidor acha sozinho.
//
// Entradas inválidas são ignoradas com um aviso no log em vez de derrubar o
// servidor. Palavra sem tradução continua valendo: ela só sai quando ninguém da
// rodada está jogando naquele idioma.

import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join } from 'node:path';
import { RANDOM_CATEGORY } from './config.js';
import { compact, mainWord } from './text.js';
import { wordCode } from './wordCode.js';
import { logger } from './logger.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const WORDS_PATH = process.env.WORDS_FILE || join(__dirname, 'words.json');

/** Idioma do words.json (e o de quem não informar um idioma conhecido). */
export const BASE_LANG = 'pt-BR';

export const MIN_WORDS_PER_CATEGORY = 10;

const cleanText = (value) => (typeof value === 'string' ? value.trim() : '');

/** A mesma palavra, com ou sem nota de sentido: "Cruzeiro (time)" = "Cruzeiro". */
const keyOf = (word) => compact(mainWord(word));

export function parseWordBank(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const categories = new Map();
  const warnings = [];
  const entries = Object.entries(data?.categories ?? {});
  for (const [key, cat] of entries) {
    if (!/^[a-z][a-zA-Z0-9]*$/.test(key) || key === RANDOM_CATEGORY) {
      warnings.push(`categoria "${key}" ignorada: chave inválida`);
      continue;
    }
    const seen = new Set();
    const words = [];
    for (const item of cat?.words ?? []) {
      const word = cleanText(item?.word);
      const similar = cleanText(item?.similar);
      if (!word || !similar) {
        warnings.push(`${key}: entrada sem "word" ou "similar" ignorada`);
        continue;
      }
      const k = keyOf(word);
      if (k === keyOf(similar)) {
        warnings.push(`${key}: "${word}" tem o par igual à palavra`);
        continue;
      }
      if (seen.has(k)) {
        warnings.push(`${key}: "${word}" duplicada`);
        continue;
      }
      seen.add(k);
      // `code` vem sempre do português: a memória de palavras vistas vale em qualquer idioma.
      words.push({
        word, similar, code: wordCode(mainWord(word)), similarCode: wordCode(mainWord(similar)), tr: {},
      });
    }
    if (words.length < MIN_WORDS_PER_CATEGORY) {
      warnings.push(`categoria "${key}" ignorada: só ${words.length} palavras válidas`);
      continue;
    }
    categories.set(key, {
      key,
      labels: { [BASE_LANG]: String(cat.label || key).slice(0, 30) },
      emoji: String(cat.emoji || '🎯').slice(0, 8),
      words,
    });
  }
  if (categories.size === 0) throw new Error('words.json não tem nenhuma categoria válida');
  return { categories, warnings };
}

/**
 * Junta as traduções de um idioma ao banco já carregado.
 * Formato: { categories: { comida: { label: "Food", words: { "Maçã": ["Apple", "Pear"] } } } }
 */
export function parseTranslations(lang, raw, categories) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const warnings = [];
  for (const [key, cat] of Object.entries(data?.categories ?? {})) {
    const target = categories.get(key);
    if (!target) {
      warnings.push(`${lang}: categoria "${key}" não existe em words.json`);
      continue;
    }
    if (cleanText(cat?.label)) target.labels[lang] = cleanText(cat.label).slice(0, 30);
    const byWord = new Map(target.words.map((w) => [keyOf(w.word), w]));
    for (const [original, pair] of Object.entries(cat?.words ?? {})) {
      const entry = byWord.get(keyOf(original));
      const word = cleanText(pair?.[0]);
      const similar = cleanText(pair?.[1]);
      if (!entry) warnings.push(`${lang}/${key}: "${original}" não existe em words.json`);
      else if (!word || !similar) warnings.push(`${lang}/${key}: "${original}" sem tradução ou sem par`);
      else if (keyOf(word) === keyOf(similar)) warnings.push(`${lang}/${key}: "${original}" tem o par igual à palavra`);
      else entry.tr[lang] = { word, similar };
    }
  }
  return { warnings };
}

/** Arquivos de tradução ao lado do words.json: words.en.json -> { en: "…/words.en.json" }. */
function translationFiles(path) {
  const base = basename(path, '.json');
  const found = {};
  for (const file of readdirSync(dirname(path))) {
    const lang = file.startsWith(`${base}.`) && file.match(/\.([a-z]{2}(?:-[A-Z]{2})?)\.json$/)?.[1];
    if (lang && lang !== BASE_LANG) found[lang] = join(dirname(path), file);
  }
  return found;
}

export class WordBank {
  constructor() {
    this.categories = new Map();
    this.known = new Set(); // todas as palavras e parecidas (em todos os idiomas), compactas
    this.langs = [BASE_LANG];
  }

  load(path = WORDS_PATH) {
    const { categories, warnings } = parseWordBank(readFileSync(path, 'utf8'));
    warnings.forEach((w) => logger.warn(`[words.json] ${w}`));
    const translations = Object.fromEntries(
      Object.entries(translationFiles(path)).map(([lang, file]) => [lang, readFileSync(file, 'utf8')]),
    );
    this.use(categories, translations);
    const extra = this.langs.filter((l) => l !== BASE_LANG).map((l) => `${l}: ${this.totalWords(l)}`).join(', ');
    logger.info(`Banco de palavras: ${categories.size} categorias, ${this.totalWords()} palavras${extra ? ` (${extra})` : ''}`);
    return this;
  }

  /** Usa um banco já lido (+ traduções { idioma: json }). */
  use(categories, translations = {}) {
    this.categories = categories;
    this.langs = [BASE_LANG];
    for (const [lang, raw] of Object.entries(translations)) {
      parseTranslations(lang, raw, categories).warnings.forEach((w) => logger.warn(`[words] ${w}`));
      this.langs.push(lang);
    }
    this.known = new Set();
    for (const c of categories.values()) {
      for (const entry of c.words) {
        for (const { word, similar } of [entry, ...Object.values(entry.tr)]) {
          this.known.add(keyOf(word));
          this.known.add(keyOf(similar));
        }
      }
    }
    return this;
  }

  /** Idiomas em que dá para receber a palavra secreta. */
  languages() {
    return [...this.langs];
  }

  /** Idioma pedido pelo jogador, se existir; senão o do banco original. */
  normalizeLang(lang) {
    return this.langs.includes(lang) ? lang : BASE_LANG;
  }

  /** A palavra e a parecida no idioma pedido (sem tradução: em português mesmo). */
  textFor(entry, lang) {
    const { word, similar } = entry.tr[lang] ?? entry;
    return { word, similar };
  }

  /** A palavra (já compacta) existe no jogo, como palavra secreta ou parecida? */
  isKnownWord(compactWord) {
    return this.known.has(compactWord);
  }

  totalWords(lang = BASE_LANG) {
    let n = 0;
    for (const c of this.categories.values()) n += this.playable(c.key, [lang]).length;
    return n;
  }

  has(key) {
    return key === RANDOM_CATEGORY || this.categories.has(key);
  }

  keys() {
    return [...this.categories.keys()];
  }

  /** Normaliza uma lista de categorias: remove inválidas; vazia => todas. */
  normalizeKeys(keys) {
    const valid = (keys || []).filter((k) => this.categories.has(k));
    return valid.length ? [...new Set(valid)] : this.keys();
  }

  /** Lista pública (sem as palavras!) para o host montar o seletor de temas. */
  publicList() {
    return [...this.categories.values()].map(({ key, labels, emoji }) => ({
      key,
      labels: { ...labels },
      emoji,
      counts: Object.fromEntries(this.langs.map((lang) => [lang, this.playable(key, [lang]).length])),
    }));
  }

  /** Palavras de um tema que existem em TODOS os idiomas pedidos. */
  playable(key, langs = [BASE_LANG]) {
    const needed = langs.filter((l) => l !== BASE_LANG);
    const { words } = this.categories.get(key);
    return needed.length ? words.filter((w) => needed.every((l) => w.tr[l])) : words;
  }

  optionsFor(categoryKeys) {
    if (Array.isArray(categoryKeys)) return this.normalizeKeys(categoryKeys);
    if (categoryKeys === RANDOM_CATEGORY || !this.categories.has(categoryKeys)) return this.keys();
    return [categoryKeys];
  }

  /** Temas escolhidos -> [tema, palavras que servem para os idiomas da rodada]. */
  pools(categoryKeys, langs) {
    const options = this.optionsFor(categoryKeys);
    const pools = options.map((key) => [key, this.playable(key, langs)]).filter(([, words]) => words.length > 0);
    // Nenhum tema escolhido tem tradução? Melhor uma palavra em português do que travar o jogo.
    return pools.length ? pools : options.map((key) => [key, this.categories.get(key).words]);
  }

  /**
   * Sorteia o tema (entre os escolhidos) e a palavra.
   * - `used`: palavras já sorteadas NESTA sala (Set de "categoria:palavra").
   * - `seen`: códigos (wordCode) das palavras que alguém do grupo já viu em
   *   outras partidas/noites. Primeiro tenta uma palavra que ninguém viu; se
   *   todas já saíram, aceita uma vista antes (mas nunca repete na mesma sala
   *   enquanto houver outra opção).
   * - `langs`: idiomas de quem está na rodada (só saem palavras que existem em todos).
   */
  pick(categoryKeys, used = new Set(), rng = Math.random, seen = null, langs = [BASE_LANG]) {
    const pools = this.pools(categoryKeys, langs);
    const notUsed = ([key, words]) => [key, words.filter((w) => !used.has(`${key}:${w.word}`))];
    const fresh = ([key, words]) => [key, words.filter((w) => !seen?.has(w.code))];
    const some = ([, words]) => words.length > 0;
    const choose = (list) => list[Math.floor(rng() * list.length)];

    const unused = pools.map(notUsed).filter(some);
    const unseen = unused.map(fresh).filter(some);
    let pool = choose(unseen.length ? unseen : unused);
    if (!pool) {
      // Tudo já saiu nesta sala: recomeça um dos temas
      pool = choose(pools);
      for (const w of pool[1]) used.delete(`${pool[0]}:${w.word}`);
    }
    const [category, words] = pool;
    const entry = choose(words);
    used.add(`${category}:${entry.word}`);
    return { category, entry };
  }

  /** Quantas palavras os temas escolhidos têm, e quantas ninguém do grupo viu. */
  countFresh(categoryKeys, used = new Set(), seen = null, langs = [BASE_LANG]) {
    let total = 0;
    let fresh = 0;
    for (const [key, words] of this.pools(categoryKeys, langs)) {
      total += words.length;
      for (const w of words) if (!used.has(`${key}:${w.word}`) && !seen?.has(w.code)) fresh += 1;
    }
    return { total, fresh };
  }
}

export const wordBank = new WordBank();
