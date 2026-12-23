import { io } from 'socket.io-client';

// Em dev o Vite faz proxy de /socket.io para o servidor (mesma origem).
// Em deploy separado (front num host, back em outro), defina VITE_SERVER_URL.
const URL = import.meta.env.VITE_SERVER_URL || undefined;

// Tem que ser igual ao PROTOCOL_VERSION do servidor (server/src/config.js). Se não
// for, este app é uma versão antiga guardada no aparelho e pede para recarregar.
export const PROTOCOL = 4;

export const socket = io(URL, {
  auth: { protocol: PROTOCOL },
  autoConnect: false,
  transports: ['websocket', 'polling'],
  reconnection: true,
  reconnectionDelay: 600,
  reconnectionDelayMax: 4000,
  timeout: 8000,
});

/**
 * emit com confirmação + limite de espera; nunca lança exceção. Responde
 * { ok: true, … } ou { ok: false, code, params } (texto: errorText em src/i18n).
 */
export async function request(event, payload) {
  if (!socket.connected) return { ok: false, code: 'OFFLINE' };
  try {
    const args = payload === undefined ? [event] : [event, payload];
    return await socket.timeout(8000).emitWithAck(...args);
  } catch {
    return { ok: false, code: 'TIMEOUT' };
  }
}
