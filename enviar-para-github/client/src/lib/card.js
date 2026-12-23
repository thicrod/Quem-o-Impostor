// Regras de exibição da carta secreta.

import { splitNote } from './format.js';

/** O 🃏 do topo: dá para espiar a própria carta depois de guardada e até o resultado. */
export function canPeek(room) {
  if (!room?.you?.card || room.phase === 'result') return false;
  return room.phase !== 'reveal' || room.you.seen;
}

// Largura de uma letra da fonte dos títulos, em proporção ao tamanho dela. Medido nas ~11.400
// palavras do banco: de 8 letras para cima, nenhuma passa de 0,59 (e as curtas sempre cabem).
const LETTER = 0.6;
const pieces = (text) => text.split(/\s+|(?<=-)/).map((p) => p.length);

/**
 * Tamanho da palavra secreta: `max` rem ou, se for menos, o que faz o pedaço mais comprido
 * (o que o navegador não quebra: "Superaquecimento") caber na largura da caixa — `cqw` é 1%
 * dela, então quem usa isto tem que estar dentro de um `@container`. Frases viram três ou quatro
 * linhas: aí a altura da carta (`cqh`) também conta.
 */
export function wordSize(text, max) {
  const { word, note } = splitNote(text);
  const longest = Math.max(1, ...pieces(word), ...pieces(note).map((n) => Math.ceil(n / 2))); // a nota tem metade do tamanho
  const phrase = word.length > 16 ? ', max(1.75rem, 11cqh)' : '';
  return `min(${max}rem, ${(100 / (longest * LETTER)).toFixed(1)}cqw${phrase})`;
}
