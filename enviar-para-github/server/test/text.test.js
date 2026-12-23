import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  compact, editDistance, isCorrectGuess, isVariationOf, mainWord, sanitizeText, stem, validateClue, validateNickname,
  wordShape,
} from '../src/text.js';

test('pistas bloqueiam a palavra secreta e variações óbvias', () => {
  for (const clue of ['pizza', 'Pizza', 'pizzas', 'PIZZA', 'pizzA', 'piza', 'pizzaria', 'Pízza', 'pizza!']) {
    const r = validateClue(clue, { protectedWords: ['Pizza'] });
    assert.equal(r.ok, false, `"${clue}" deveria ser bloqueada`);
  }
});

test('pistas legítimas continuam funcionando', () => {
  for (const clue of ['forno', 'queijo', 'Itália', 'massa', 'redonda', 'delivery']) {
    const r = validateClue(clue, { protectedWords: ['Pizza'] });
    assert.equal(r.ok, true, `"${clue}" deveria ser aceita (${r.code})`);
  }
  // Palavras parecidas só no começo não são bloqueadas por engano
  assert.equal(validateClue('bolacha', { protectedWords: ['Bola'] }).ok, true);
  assert.equal(validateClue('mesada', { protectedWords: ['Mesa'] }).ok, true);
  assert.equal(validateClue('bola', { protectedWords: ['Futebol'] }).ok, true);
  assert.equal(validateClue('paris', { protectedWords: ['Torre Eiffel'] }).ok, true);
});

test('singular/plural, diminutivo e palavras compostas', () => {
  assert.ok(isVariationOf('gatos', 'Gato'));
  assert.ok(isVariationOf('gatinho', 'Gato'));
  assert.ok(isVariationOf('cachorrinho', 'Cachorro'));
  assert.ok(isVariationOf('leões', 'Leão'));
  assert.ok(isVariationOf('animais', 'Animal'));
  assert.ok(isVariationOf('flores', 'Flor'));
  assert.ok(isVariationOf('pães', 'Pão'));
  assert.ok(isVariationOf('eiffel', 'Torre Eiffel'));
  assert.ok(isVariationOf('torre', 'Torre Eiffel'));
  assert.ok(isVariationOf('guardachuva', 'Guarda-chuva'));
  assert.ok(isVariationOf('mundo', 'Copa do Mundo'));
  assert.ok(isVariationOf('pão', 'Pão de queijo'));
  assert.ok(isVariationOf('paes', 'Pão de queijo'));
  assert.ok(!isVariationOf('do', 'Copa do Mundo'));
});

test('pedaços curtos da palavra também entregam ("TV", "pé", "vu")', () => {
  const blocked = [['vu', 'Déjà vu'], ['pe', 'Pé de moleque'], ['Pé', 'Pé de moleque'], ['tv', 'Smart TV'], ['ar', 'Ar-condicionado'], ['10', 'Camisa 10']];
  for (const [clue, word] of blocked) assert.equal(isVariationOf(clue, word), true, `${clue} em ${word}`);
  assert.equal(isVariationOf('TV', 'TV tower', { lang: 'en' }), true);
  assert.equal(isVariationOf('go', 'Just Go with It', { lang: 'en' }), true);
  // "de", "da", "of"… não dizem nada: continuam liberados
  for (const [clue, word] of [['de', 'Pão de queijo'], ['da', 'Diabo-da-tasmânia'], ['no', 'Uma Noite no Museu']]) assert.equal(isVariationOf(clue, word), false, clue);
  assert.equal(isVariationOf('of', 'Hearts of palm', { lang: 'en' }), false);
  // e uma pista parecida, mas diferente, também
  assert.equal(isVariationOf('par', 'Ar-condicionado'), false);
  assert.equal(isVariationOf('pó', 'Pé de moleque'), false);
});

test('formato da pista: uma palavra, sem símbolos, tamanho', () => {
  assert.equal(validateClue('duas palavras').code, 'CLUE_ONE_WORD');
  assert.equal(validateClue('').code, 'CLUE_EMPTY');
  assert.equal(validateClue('   ').code, 'CLUE_EMPTY');
  assert.equal(validateClue('<script>').code, 'CLUE_INVALID');
  assert.equal(validateClue('a').code, 'CLUE_TOO_SHORT');
  assert.equal(validateClue('x'.repeat(30)).code, 'CLUE_TOO_LONG');
  assert.equal(validateClue('guarda-roupa').ok, true);
  assert.equal(validateClue('queijo', { usedClues: ['Queijo'] }).code, 'CLUE_REPEATED');
  assert.equal(validateClue('queijos', { usedClues: ['queijo'] }).code, 'CLUE_REPEATED');
});

test('palpite final tolera acento, caixa, plural e erro de digitação', () => {
  assert.ok(isCorrectGuess('PIZZA', 'Pizza'));
  assert.ok(isCorrectGuess('pizzas', 'Pizza'));
  assert.ok(isCorrectGuess('pao de queijo', 'Pão de queijo'));
  assert.ok(isCorrectGuess('torre eifel', 'Torre Eiffel'));
  assert.ok(!isCorrectGuess('lasanha', 'Pizza'));
  assert.ok(!isCorrectGuess('', 'Pizza'));
  assert.ok(!isCorrectGuess('gata', 'Pato'));
});

test('palpite final: outra palavra do jogo não conta como erro de digitação', () => {
  const known = new Set(['cabra', 'cobra', 'queixo', 'queijo', 'cookies']);
  const isOtherWord = (c) => known.has(c);
  assert.ok(isCorrectGuess('cabra', 'Cobra'), 'sem a lista: comportamento antigo (1 letra de diferença)');
  assert.ok(!isCorrectGuess('Cabra', 'Cobra', { isOtherWord }), 'cabra é outro animal do jogo');
  assert.ok(!isCorrectGuess('queixo', 'Queijo', { isOtherWord }));
  assert.ok(isCorrectGuess('cobar', 'Cobra', { isOtherWord }), 'erro de digitação continua valendo');
  assert.ok(isCorrectGuess('COBRAS', 'Cobra', { isOtherWord }), 'plural continua valendo');
  assert.ok(isCorrectGuess('cookies', 'Cookie', { isOtherWord }), 'plural vale mesmo sendo outra palavra do jogo');
});

test('apelidos', () => {
  assert.equal(validateNickname('Jo').ok, true);
  assert.equal(validateNickname('J').code, 'NICK_SHORT');
  assert.equal(validateNickname('x'.repeat(17)).code, 'NICK_LONG');
  assert.equal(validateNickname('<b>oi</b>').code, 'NICK_INVALID');
  assert.equal(validateNickname('  Ana   Clara ').nickname, 'Ana Clara');
  assert.equal(validateNickname('João Pedro').ok, true);
});

test('sanitização remove caracteres invisíveis e colapsa espaços', () => {
  assert.equal(sanitizeText('oi​‮  mundo\n\n', 50), 'oi mundo');
  assert.equal(sanitizeText(123, 10), '');
  assert.equal(sanitizeText('a'.repeat(300), 200).length, 200);
});

test('helpers de normalização', () => {
  assert.equal(compact('Pão-de-Açúcar!'), 'paodeacucar');
  assert.equal(stem('pizzas'), 'pizza');
  assert.equal(stem('leoes'), 'leao');
  assert.equal(editDistance('pizza', 'piza'), 1);
  assert.equal(editDistance('leao', 'leoa'), 1);
});

test('nota entre parênteses explica o sentido, mas não faz parte da palavra', () => {
  assert.equal(mainWord('Cruzeiro (time)'), 'Cruzeiro');
  assert.equal(mainWord('Pão de queijo'), 'Pão de queijo');
  assert.equal(mainWord('(só nota)'), '(só nota)', 'nunca sobra uma palavra vazia');

  // palpite: basta a palavra; a nota sozinha não vale
  assert.ok(isCorrectGuess('cruzeiro', 'Cruzeiro (time)'));
  assert.ok(isCorrectGuess('Queen', 'Queen (band)', { lang: 'en' }));
  assert.ok(isCorrectGuess('queen (band)', 'Queen (band)', { lang: 'en' }));
  assert.ok(!isCorrectGuess('band', 'Queen (band)', { lang: 'en' }));

  // pista: a palavra é bloqueada; o sentido dela é uma pista normal
  assert.ok(isVariationOf('cruzeiros', 'Cruzeiro (time)'));
  assert.ok(!isVariationOf('time', 'Cruzeiro (time)'));
  assert.ok(isVariationOf('queens', 'Queen (band)', { lang: 'en' }));
  assert.ok(!isVariationOf('band', 'Queen (band)', { lang: 'en' }));
});

test('ajuda "nº de letras": conta as letras de cada palavra, sem a nota', () => {
  assert.deepEqual(wordShape('Pão de queijo'), [3, 2, 6]);
  assert.deepEqual(wordShape('Guarda-chuva'), [6, 5]);
  assert.deepEqual(wordShape('Cruzeiro (time)'), [8]);
});
