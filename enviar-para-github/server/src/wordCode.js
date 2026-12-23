// "Impressão digital" curta de uma palavra (5 caracteres), usada para lembrar
// quais palavras um grupo já viu SEM guardar as palavras em si.
// O celular recebe o código pronto (na carta e no resultado) e só guarda a lista.

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_';

export const WORD_CODE_LENGTH = 5;
export const WORD_CODE_REGEX = /^[0-9A-Za-z_-]*$/;

/** "Pão de Queijo" e "pao de queijo" dão o mesmo código (sem acento, caixa ou espaços). */
export function wordCode(word) {
  const s = String(word)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  // FNV-1a de 32 bits, reduzido a 30 bits = 5 caracteres de 6 bits
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h &= 0x3fffffff;
  let out = '';
  for (let i = 0; i < WORD_CODE_LENGTH; i += 1) {
    out = ALPHABET[h & 63] + out;
    h >>>= 6;
  }
  return out;
}
