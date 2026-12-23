import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WORDS_PATH, WordBank, parseTranslations, parseWordBank, wordBank } from '../src/wordBank.js';
import { compact, mainWord } from '../src/text.js';
import { wordCode } from '../src/wordCode.js';

process.env.LOG_LEVEL = 'silent';

const REQUIRED = [
  'comida', 'animais', 'futebol', 'filmes', 'objetos', 'lugares', 'geral',
  'profissoes', 'tecnologia', 'jogos', 'musica', 'marcas', 'paises', 'esportes',
  'escola', 'internet', 'culturaPop', 'veiculos', 'roupas', 'natureza', 'brasil', 'casa', 'fantasia',
  'series', 'desenhos', 'herois', 'feriados', 'bebidas', 'doces', 'corpo', 'ciencia', 'historia', 'acoes', 'sentimentos',
];

// Palavras antigas que existem em duas categorias com sentidos diferentes (Bateria, Tênis, Tubarão…).
const LEGACY_DUPLICATES = new Set([
  'tubarao', 'bicicleta', 'uniforme', 'avatar', 'barbie', 'mochila', 'caderno', 'anel', 'colar', 'skate',
  'biblioteca', 'sotao', 'laboratorio', 'disney', 'astronauta', 'detetive', 'microfone', 'bateria', 'monitor', 'tenis', 'jetski',
]);

test('words.json é válido e tem todas as categorias com 100+ palavras', () => {
  const raw = JSON.parse(readFileSync(WORDS_PATH, 'utf8'));
  const { categories, warnings } = parseWordBank(raw);
  assert.deepEqual(warnings, [], `avisos: ${warnings.join('; ')}`);
  for (const key of REQUIRED) {
    const cat = categories.get(key);
    assert.ok(cat, `categoria ${key} ausente`);
    assert.ok(cat.words.length >= 100, `${key} tem só ${cat.words.length} palavras`);
    assert.ok(cat.labels['pt-BR'] && cat.emoji, `${key} sem label/emoji`);
    for (const { word, similar } of cat.words) {
      assert.notEqual(compact(mainWord(word)), compact(mainWord(similar)), `${key}: par igual (${word})`);
    }
  }
  // uma palavra secreta aparece em uma categoria só
  const where = new Map();
  for (const [key, cat] of categories) {
    for (const { word } of cat.words) {
      const k = compact(mainWord(word));
      assert.ok(!where.has(k) || where.get(k) === key || LEGACY_DUPLICATES.has(k), `"${word}" em ${where.get(k)} e ${key}`);
      where.set(k, key);
    }
  }
});

test('o banco conhece todas as palavras e parecidas (para conferir palpites)', () => {
  wordBank.load();
  assert.ok(wordBank.isKnownWord(compact('Pizza')));
  assert.ok(wordBank.isKnownWord(compact('Lasanha')), 'parecidas também contam');
  assert.ok(wordBank.isKnownWord(compact('Lasagna')), 'e as traduções também');
  assert.ok(!wordBank.isKnownWord(compact('palavra que não existe')));
});

test('entradas inválidas são ignoradas com aviso (não derrubam o servidor)', () => {
  const words = Array.from({ length: 12 }, (_, i) => ({ word: `w${i}`, similar: `s${i}` }));
  const { categories, warnings } = parseWordBank({
    categories: {
      boa: { label: 'Boa', emoji: '✅', words: [...words, { word: 'x' }, { word: 'Igual', similar: 'igual' }, words[0]] },
      pequena: { label: 'Pequena', words: words.slice(0, 3) },
      'Chave Ruim': { words },
    },
  });
  assert.equal(categories.size, 1);
  assert.equal(categories.get('boa').words.length, 12);
  assert.ok(warnings.length >= 4);
});

test('sorteio evita repetir palavras e categoria aleatória escolhe uma categoria real', () => {
  wordBank.load();
  const used = new Set();
  const seen = new Set();
  const total = wordBank.categories.get('comida').words.length;
  for (let i = 0; i < total; i += 1) {
    const pick = wordBank.pick('comida', used);
    assert.ok(!seen.has(pick.entry.word), `repetiu ${pick.entry.word}`);
    seen.add(pick.entry.word);
  }
  // esgotou: recomeça sem travar
  assert.ok(wordBank.pick('comida', used).entry.word);
  const random = wordBank.pick('aleatoria', new Set());
  assert.ok(wordBank.categories.has(random.category));
});

test('lista pública nunca contém as palavras', () => {
  const list = wordBank.publicList();
  assert.ok(list.length >= 23);
  for (const c of list) {
    assert.deepEqual(Object.keys(c).sort(), ['counts', 'emoji', 'key', 'labels']);
    assert.ok(c.labels['pt-BR'] && c.labels.en && c.counts['pt-BR'] >= c.counts.en);
  }
});

test('nota entre parênteses não muda a palavra: mesmo código, mesma tradução, sem duplicar', () => {
  const words = Array.from({ length: 10 }, (_, i) => ({ word: `w${i}`, similar: `s${i}` }));
  const { categories, warnings } = parseWordBank({
    categories: {
      x: { label: 'X', words: [...words, { word: 'Cruzeiro (time)', similar: 'Santos (time)' }, { word: 'Cruzeiro', similar: 'Bahia' }] },
    },
  });
  assert.ok(warnings.some((w) => w.includes('duplicada')), 'com ou sem nota é a mesma palavra');
  const entry = categories.get('x').words.at(-1);
  assert.equal(entry.word, 'Cruzeiro (time)', 'a carta mostra a nota');
  assert.equal(entry.code, wordCode('Cruzeiro'), 'o celular que já viu a palavra continua lembrando dela');
  assert.equal(entry.similarCode, wordCode('Santos'));

  // a tradução pode citar a palavra com ou sem a nota
  assert.deepEqual(parseTranslations('en', { categories: { x: { words: { Cruzeiro: ['Cruzeiro (club)', 'Santos (club)'] } } } }, categories).warnings, []);
  assert.equal(entry.tr.en.word, 'Cruzeiro (club)');

  const bank = new WordBank().use(categories);
  assert.ok(bank.isKnownWord('cruzeiro') && bank.isKnownWord('santos'));
});

test('nenhuma nota repete o nome de um tema', () => {
  wordBank.load();
  const labels = new Set([...wordBank.categories.values()].flatMap((c) => Object.values(c.labels).map(compact)));
  for (const [key, cat] of wordBank.categories) {
    for (const entry of cat.words) {
      for (const { word, similar } of [entry, ...Object.values(entry.tr)]) {
        for (const text of [word, similar]) {
          const note = text.slice(mainWord(text).length);
          if (note) assert.ok(!labels.has(compact(note)), `${key}: "${text}" entrega o tema`);
        }
      }
    }
  }
});
