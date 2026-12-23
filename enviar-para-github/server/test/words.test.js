// Palavras sem repetir entre noites de jogo: cada celular lembra os códigos das
// palavras que já viu e a sala sorteia, de preferência, palavras que ninguém viu.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createRoomWith, everyone, everyoneVotes, finishDiscussion, playClueRound, roles, startAndReveal,
  startServer, voteAndContinue,
} from './helpers.js';
import { mainWord } from '../src/text.js';
import { wordCode } from '../src/wordCode.js';
import { wordBank } from '../src/wordBank.js';

let server;
const bots = [];

before(async () => {
  server = await startServer();
});

after(async () => {
  bots.forEach((b) => b.close());
  await server.close();
});

const codesOf = (words) => words.map((w) => w.code).join('');

test('código da palavra: ignora acento/caixa/espaço', () => {
  for (const w of ['Pão de queijo', 'Coração', 'Ação', 'São Paulo', 'X-tudo', '7 a 1', 'Ícaro', 'Çedilha']) {
    assert.match(wordCode(w), /^[0-9A-Za-z_-]{5}$/);
  }
  assert.equal(wordCode('Pão de Queijo'), wordCode('pao de queijo'));
  assert.equal(wordCode('Pão de queijo'), wordCode('PAODEQUEIJO'));
  assert.notEqual(wordCode('Pizza'), wordCode('Lasanha'));
  // quase sem colisões no banco inteiro
  const all = [...wordBank.categories.values()].flatMap((c) => c.words.map((w) => w.code));
  const unique = new Set(all);
  const words = new Set([...wordBank.categories.values()].flatMap((c) => c.words.map((w) => mainWord(w.word).toLowerCase())));
  assert.ok(unique.size >= words.size - 2, `colisões demais: ${words.size - unique.size}`);
});

test('sorteio prefere palavras que ninguém do grupo viu', () => {
  const comida = wordBank.categories.get('comida').words;
  const fresh = comida.slice(0, 3);
  const seen = new Set(comida.slice(3).map((w) => w.code));
  const used = new Set();
  const picked = [0, 1, 2].map(() => wordBank.pick(['comida'], used, Math.random, seen).entry.word);
  assert.deepEqual([...picked].sort(), fresh.map((w) => w.word).sort(), 'as 3 nunca vistas saem primeiro');
  // acabaram as inéditas: vem uma já vista, mas nunca repete na mesma sala
  const fourth = wordBank.pick(['comida'], used, Math.random, seen).entry.word;
  assert.ok(!picked.includes(fourth));
  // com mais de uma categoria, pula a que já foi toda vista
  const allComida = new Set(comida.map((w) => w.code));
  for (let i = 0; i < 20; i += 1) {
    const r = wordBank.pick(['comida', 'animais'], new Set(), Math.random, allComida);
    assert.equal(r.category, 'animais');
  }
  // contagem de inéditas
  assert.deepEqual(wordBank.countFresh(['comida'], new Set(), seen), { total: comida.length, fresh: 3 });
});

test('sala junta o que cada celular já viu e mostra quantas palavras novas restam', async () => {
  const { bots: three, host } = await createRoomWith(server.url, 3, { names: ['Vista1', 'Vista2', 'Vista3'] });
  bots.push(...three);
  assert.equal((await host.request('settings:update', { categories: ['comida'] })).ok, true);
  const comida = wordBank.categories.get('comida').words;
  await host.waitFor((b) => b.state.words?.total === comida.length, { label: 'contagem' });
  assert.equal(host.state.words.fresh, comida.length);

  // cada um já viu uma parte; juntos, só 2 palavras são inéditas
  const fresh = comida.slice(-2).map((w) => w.word);
  const rest = comida.slice(0, -2);
  const third = Math.ceil(rest.length / 3);
  for (const [i, b] of three.entries()) {
    const res = await b.request('words:seen', { codes: codesOf(rest.slice(i * third, (i + 1) * third)) });
    assert.equal(res.ok, true, res.code);
  }
  await host.waitFor((b) => b.state.words.fresh === 2, { label: '2 inéditas' });

  // validação do pacote
  assert.equal((await host.request('words:seen', { codes: 'abc' })).ok, false, 'tamanho errado');
  assert.equal((await host.request('words:seen', { codes: 'ab$de' })).ok, false, 'caractere inválido');
  assert.equal((await host.request('words:seen', { codes: 'a'.repeat(5 * 601) })).ok, false, 'grande demais');
  assert.equal((await host.request('words:seen', { codes: 123 })).ok, false, 'tipo errado');

  // as duas próximas partidas usam exatamente as palavras inéditas
  const secrets = [];
  for (let round = 0; round < 2; round += 1) {
    secrets.push(await startAndReveal(three));
    assert.equal((await host.request('game:end')).ok, true);
    await host.waitPhase('lobby');
  }
  assert.deepEqual(secrets.sort(), [...fresh].sort());
  assert.equal(host.state.words.fresh, 0, 'acabaram as inéditas desta categoria');
});

test('o código que o celular guarda vem do servidor e não depende do idioma', async () => {
  const { bots: three } = await createRoomWith(server.url, 3, { names: ['Mem1', 'Mem2', 'Mem3'], langs: ['pt-BR', 'en', 'en'] });
  bots.push(...three);
  await startAndReveal(three);
  const { innocents, impostor } = roles(three);
  assert.match(innocents[0].card.code, /^[0-9A-Za-z_-]{5}$/);
  assert.equal(innocents[0].card.code, innocents[1].card.code, 'mesma palavra = mesmo código em qualquer idioma');
  assert.equal(impostor.card.code, null, 'o impostor não recebe nem o código');
  await playClueRound(three);
  await finishDiscussion(three);
  await voteAndContinue(three, everyoneVotes(three, innocents[0]), 'result');
  await everyone(three, (b) => b.waitPhase('result'));
  for (const b of three) assert.deepEqual(b.state.game.result.codes, [innocents[0].card.code]);
});
