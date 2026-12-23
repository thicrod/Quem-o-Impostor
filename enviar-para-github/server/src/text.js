// Utilitários de texto: sanitização, normalização e as regras "inteligentes"
// de pistas e palpites. Tudo roda no servidor — o cliente só faz checagens
// cosméticas para dar feedback imediato.
//
// Nada aqui devolve frases prontas: só códigos (e números para completar a frase).
// Quem escreve o texto, no idioma de cada jogador, é o cliente (client/src/i18n).

import { LIMITS } from './config.js';

// Idioma do banco original (words.json). As regras de plural/diminutivo abaixo são dele;
// qualquer outro idioma usa as regras do inglês (plural em -s e derivações em -ing/-er).
const BASE = 'pt-BR';

// Caracteres de controle, zero-width e overrides bidirecionais (usados para
// "esconder" texto ou inverter a exibição).
// eslint-disable-next-line no-control-regex
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤⁦-⁯﻿]/g;

/** Remove caracteres invisíveis/controle, colapsa espaços e corta no limite. */
export function sanitizeText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFC')
    .replace(INVISIBLE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/** minúsculas, sem acentos, sem pontuação. "Pão-de-Açúcar!" -> "pao de acucar" */
export function normalize(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Forma compacta sem espaços: "Torre Eiffel" -> "torreeiffel" */
export const compact = (value) => normalize(value).replace(/ /g, '');

/**
 * A palavra sem a nota de sentido: "Cruzeiro (time)" -> "Cruzeiro".
 * Ninguém vê o tema, então uma palavra com mais de um sentido se explica na própria
 * carta. A nota é só para ler: não vale como palpite nem é proibida como pista.
 */
export const mainWord = (text) => String(text ?? '').replace(/(?<=\S)\s*\([^()]*\)\s*$/, '');

/** "Pão de queijo" -> [3, 2, 6] (letras de cada palavra). Ajuda opcional do impostor. */
export function wordShape(word) {
  return mainWord(word)
    .split(/[\s-]+/)
    .map((part) => part.replace(/[^\p{L}\p{N}]/gu, '').length)
    .filter((n) => n > 0);
}

/**
 * Singulariza de forma aproximada (português). Não precisa ser perfeito,
 * só precisa pegar os plurais óbvios: pizzas, flores, animais, pães, homens.
 */
export function stem(word) {
  let w = word;
  if (w.length <= 3) return w;
  if (/(oes|aes|aos)$/.test(w)) return `${w.slice(0, -3)}ao`;
  if (w.endsWith('ais')) return `${w.slice(0, -3)}al`;
  if (w.endsWith('eis') && w.length > 4) return `${w.slice(0, -3)}el`;
  if (w.endsWith('ois')) return `${w.slice(0, -3)}ol`;
  if (w.endsWith('ns')) return `${w.slice(0, -2)}m`;
  if (/(res|zes|ses)$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  return w;
}

/** Distância de Damerau-Levenshtein (versão OSA: troca de letras vizinhas = 1). */
export function editDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let i = 0; i < rows; i += 1) d[i][0] = i;
  for (let j = 0; j < cols; j += 1) d[0][j] = j;
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

const STOPWORDS = new Set([
  'a', 'o', 'as', 'os', 'de', 'da', 'do', 'das', 'dos', 'e', 'em', 'no', 'na', 'nos', 'nas', 'um', 'uma',
  'the', 'of', 'and', 'in', 'on', 'to', 'for', 'with', 'an', 'at', 'by', 'from',
]);

/** Quantas edições toleramos para considerar "a mesma palavra escrita diferente". */
function tolerance(length) {
  if (length >= 8) return 2;
  if (length >= 4) return 1;
  return 0;
}

/** Radical sem diminutivo e sem vogal final: "cachorrinho" e "cachorro" -> "cachorr". */
function root(word) {
  return word.replace(/(zinh[oa]|inh[oa])$/, '').replace(/[aeo]$/, '');
}

/** Singular aproximado em inglês: cities -> city, boxes -> box, dogs -> dog. */
function stemEn(word) {
  const w = word;
  if (w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
  if (w.endsWith('ves')) return `${w.slice(0, -3)}f`;
  if (/(s|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}

/** Radical em inglês sem -ing/-er/-ed nem "e" final: dancing, dancer e dance -> "danc". */
function rootEn(word) {
  const base = stemEn(word);
  const cut = base.replace(/(ing|er|ed)$/, '');
  const r = (cut.length >= 3 && cut !== base ? cut : base).replace(/e$/, '');
  return r.length > 3 ? r.replace(/([bdgklmnprt])\1$/, '$1') : r; // swimm(ing) -> swim
}

/** Mesma palavra em inglês, a menos de plural (knife = knives)? */
const samePluralEn = (a, b) => stemEn(a) === stemEn(b)
  || stemEn(a).replace(/e$/, '') === stemEn(b).replace(/e$/, '');

/** A pista `a` é "praticamente idêntica" à palavra `b`? (já normalizadas, sem espaço) */
function nearlySame(a, b, { lang = BASE, strict = false } = {}) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (lang !== BASE) {
    if (samePluralEn(a, b)) return true;
    if (strict) return false;
    const [ra, rb] = [rootEn(a), rootEn(b)];
    if (ra.length >= 3 && ra === rb) return true;
    // Em inglês, trocar uma letra costuma dar outra palavra (house/mouse, king/ring):
    // só conta como erro de digitação com a mesma inicial e em palavras de 5+ letras.
    const limit = b.length >= 8 ? 2 : b.length >= 5 ? 1 : 0;
    return a[0] === b[0] && editDistance(a, b) <= limit;
  }
  if (strict) return stem(a) === stem(b);
  const sa = stem(a);
  const sb = stem(b);
  if (sa === sb) return true;
  const minLen = Math.min(sa.length, sb.length);
  if (editDistance(sa, sb) <= tolerance(minLen)) return true;
  const ra = root(sa);
  if (ra.length >= 3 && ra === root(sb)) return true;
  // Derivações óbvias: "pizzaria" contém "pizza", "sorveteria" contém "sorvete".
  // Só vale para palavras de 5+ letras que formam boa parte da pista, para não
  // bloquear coisas legítimas como "bolacha" (bola) ou "mesada" (mesa).
  const [short, long] = sa.length <= sb.length ? [sa, sb] : [sb, sa];
  if (short.length >= 5 && long.includes(short) && short.length / long.length >= 0.6) return true;
  return false;
}

/**
 * A pista é uma variação da palavra protegida?
 * Compara a palavra inteira (compacta) e cada termo relevante de palavras
 * compostas ("Torre Eiffel" protege "torre" e "eiffel").
 * - `lang`: idioma da palavra protegida (as regras de plural/derivação mudam);
 * - `strict`: só plural/singular, sem tolerância a erro de digitação. Usado para o
 *   idioma dos OUTROS jogadores: "show" é uma pista normal mesmo que a palavra
 *   secreta seja "Shoe" para alguém.
 */
export function isVariationOf(clue, protectedWord, options = {}) {
  const c = compact(clue);
  const word = mainWord(protectedWord);
  const whole = compact(word);
  if (!c || !whole) return false;
  if (nearlySame(c, whole, options)) return true;
  const tokens = normalize(word)
    .split(' ')
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
  if (tokens.length > 1 || (tokens.length === 1 && tokens[0] !== whole)) {
    return tokens.some((t) => nearlySame(c, t, options));
  }
  return false;
}

const fail = (code, params = {}) => ({ ok: false, code, params });

/**
 * Valida uma pista. Retorna { ok: true, clue } ou { ok: false, code, params }.
 * `protectedWords` = palavras que ESTE jogador não pode usar (a própria carta):
 * textos simples ou { text, lang, strict } (ver isVariationOf).
 * `usedClues` = pistas já dadas nesta rodada (evita repetição literal).
 */
export function validateClue(raw, { protectedWords = [], usedClues = [] } = {}) {
  const clue = sanitizeText(raw, LIMITS.CLUE_MAX + 10);
  if (!clue) return fail('CLUE_EMPTY');
  if (/\s/.test(clue)) return fail('CLUE_ONE_WORD');
  if (clue.length > LIMITS.CLUE_MAX) return fail('CLUE_TOO_LONG', { max: LIMITS.CLUE_MAX });
  if (!/^[\p{L}\p{N}][\p{L}\p{N}'-]*$/u.test(clue)) return fail('CLUE_INVALID');
  const c = compact(clue);
  if (c.length < LIMITS.CLUE_MIN) return fail('CLUE_TOO_SHORT');
  const isSecret = (w) => (typeof w === 'string' ? isVariationOf(clue, w) : isVariationOf(clue, w.text, w));
  if (protectedWords.some((w) => w && isSecret(w))) return fail('CLUE_IS_SECRET');
  if (usedClues.some((u) => compact(u) === c || stem(compact(u)) === stem(c))) return fail('CLUE_REPEATED');
  return { ok: true, clue };
}

/** "The Lion King" -> "Lion King", "a dog" -> "dog" (só se sobrar alguma coisa). */
const dropArticle = (text) => normalize(text).replace(/^(the|a|an|to) (?=.)/, '');

/**
 * O palpite final do impostor acerta a palavra? (tolerante a acento, plural e erro de digitação)
 * `isOtherWord(c)` (opcional) diz se o palpite, já compacto, é OUTRA palavra do jogo: aí ele
 * não vale como "erro de digitação" — "Cabra" não acerta "Cobra", "Queixo" não acerta "Queijo".
 * `lang` = idioma de `secretWord` (em inglês, artigo no começo não conta).
 */
export function isCorrectGuess(guess, secretWord, { isOtherWord, lang = BASE } = {}) {
  const english = lang !== BASE;
  const bare = (text) => compact(english ? dropArticle(mainWord(text)) : mainWord(text));
  const g = bare(guess);
  const w = bare(secretWord);
  if (!g || !w) return false;
  if (g === w || (english ? samePluralEn(g, w) : stem(g) === stem(w))) return true;
  if (isOtherWord?.(g)) return false;
  return editDistance(g, w) <= tolerance(w.length) && w.length >= 5;
}

/** Apelido: 2–16 caracteres, letras/números/espaço e alguns símbolos. */
export function validateNickname(raw) {
  const nickname = sanitizeText(raw, LIMITS.NICK_MAX + 20);
  if (nickname.length < LIMITS.NICK_MIN) return fail('NICK_SHORT', { min: LIMITS.NICK_MIN });
  if (nickname.length > LIMITS.NICK_MAX) return fail('NICK_LONG', { max: LIMITS.NICK_MAX });
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._'-]*$/u.test(nickname)) return fail('NICK_INVALID');
  return { ok: true, nickname };
}

/** Chave usada para detectar apelidos duplicados ("João" == "joao" == "JOÃO"). */
export const nicknameKey = (nickname) => compact(nickname);
