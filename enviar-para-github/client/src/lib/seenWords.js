// Memória das palavras que este celular já viu (só os códigos curtos que vêm do
// servidor na carta e no resultado, nunca as palavras). Ao entrar numa sala, o
// celular manda essa lista e o servidor sorteia palavras que ninguém do grupo viu
// ainda. O código é o mesmo em qualquer idioma.

import { useSyncExternalStore } from 'react';
import { local } from './storage.js';

const KEY = 'impostor:seenWords';
const MAX = 600; // ~600 palavras mais recentes (mesmo limite do servidor)
const VALID = /^[0-9A-Za-z_-]{5}$/;

const load = () => {
  const saved = local.get(KEY, []);
  return Array.isArray(saved) ? saved.filter((c) => typeof c === 'string' && VALID.test(c)).slice(-MAX) : [];
};

let codes = load();
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn());

// Outra aba do mesmo aparelho mudou a lista: acompanha (não sobrescreve o que ela guardou).
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== null && e.key !== KEY) return;
    codes = load();
    emit();
  });
}

/** Guarda os códigos das palavras vistas (a mais recente vai para o fim da fila). */
export function rememberWords(newCodes) {
  let next = codes;
  for (const code of newCodes) {
    if (!VALID.test(code ?? '') || next.at(-1) === code) continue;
    next = [...next.filter((c) => c !== code), code];
  }
  if (next === codes) return;
  codes = next.slice(-MAX);
  local.set(KEY, codes);
  emit();
}

/** Lista compacta para mandar ao servidor (códigos colados, 5 caracteres cada). */
export const seenPayload = () => codes.join('');

export function forgetSeenWords() {
  codes = [];
  local.set(KEY, codes);
  emit();
}

function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Quantas palavras este aparelho lembra. */
export const useSeenCount = () => useSyncExternalStore(subscribe, () => codes.length);
