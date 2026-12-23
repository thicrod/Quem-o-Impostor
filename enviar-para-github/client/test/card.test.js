import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canPeek, wordSize } from '../src/lib/card.js';

const room = (phase, { seen = false, card = { role: 'innocent' } } = {}) => ({ phase, you: { card, seen } });

test('🃏 aparece assim que a carta foi guardada: a tela promete "espiar de novo"', () => {
  assert.equal(canPeek(room('reveal')), false, 'a carta ainda está na tela');
  assert.equal(canPeek(room('reveal', { seen: true })), true, 'já guardou: só dá para rever pelo 🃏');
  for (const phase of ['clues', 'discussion', 'voting', 'voteReveal', 'roundEnd', 'lastChance']) assert.equal(canPeek(room(phase)), true, phase);
  assert.equal(canPeek(room('result', { seen: true })), false, 'no resultado a palavra já está aberta');
  assert.equal(canPeek(room('clues', { card: null })), false, 'espectador não tem carta');
  assert.equal(canPeek(null), false);
});

test('a palavra secreta só encolhe quando não cabe na carta', () => {
  // o limite em cqw (% da largura da caixa) depende do pedaço mais comprido que não quebra
  const cqw = (text) => Number(/([\d.]+)cqw/.exec(wordSize(text, 2.6))[1]);
  assert.match(wordSize('Pizza', 2.6), /^min\(2\.6rem, [\d.]+cqw\)$/);
  assert.ok(cqw('Misunderstanding') < cqw('Churrasqueira'));
  assert.ok(cqw('Churrasqueira') < cqw('Pizza'));
  // espaços e hífens quebram a linha: contam só os pedaços
  assert.equal(cqw('Pão de queijo'), cqw('queijo'));
  assert.equal(cqw('Tigre-dentes-de-sabre'), cqw('dentes-'));
  // a nota aparece com metade do tamanho
  assert.equal(cqw('Cruzeiro (time)'), cqw('Cruzeiro'));
  assert.equal(cqw('99 (aplicativo)'), cqw('123456'));
});

test('frase comprida também tem limite de altura (senão ocupa a carta toda)', () => {
  for (const text of ['O Curioso Caso de Benjamin Button', 'Mico-leão-dourado', 'Maria-sem-vergonha (flor)']) assert.match(wordSize(text, 2.6), /, max\(1\.75rem, 11cqh\)\)$/, text);
  for (const text of ['Pizza', 'Pão de queijo', 'Superaquecimento']) assert.doesNotMatch(wordSize(text, 2.6), /cqh/, text);
});
