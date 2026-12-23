// Configuração central do servidor. Tudo que é "regra do jogo" ou limite de
// segurança fica aqui para ser fácil de ajustar sem caçar números mágicos.

const num = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const ENV = {
  PORT: num(process.env.PORT, 3001),
  // `node src/index.js --production` funciona igual em Windows, macOS e Linux.
  NODE_ENV: process.env.NODE_ENV || (process.argv.includes('--production') ? 'production' : 'development'),
  // Origens permitidas para CORS (separadas por vírgula). Vazio = mesma origem
  // em produção e qualquer origem em desenvolvimento.
  CLIENT_ORIGIN: process.env.CLIENT_ORIGIN || '',
  TRUST_PROXY: process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true',
  // O jogo não tem cronômetro: quem avança cada fase é o host. A única espera do
  // servidor é esta: host desconectado por mais que isso => o cargo passa adiante
  // (sem isso a partida ficaria presa). 20 s dão tempo de trocar de app no celular
  // (ex.: abrir o Discord) e voltar sem perder o cargo. Os testes usam menos.
  HOST_GRACE_MS: num(process.env.HOST_GRACE_MS, 20_000),
  ROOM_TTL_MS: num(process.env.ROOM_TTL_MINUTES, 30) * 60_000,
  LOG_LEVEL: process.env.LOG_LEVEL || 'info',
};

export const isProd = ENV.NODE_ENV === 'production';

// Versão do "idioma" entre cliente e servidor. Suba quando uma mudança quebrar o
// cliente antigo: quem ainda estiver com ele guardado (app instalado, aba aberta)
// recebe um aviso para recarregar em vez de um jogo quebrado.
export const PROTOCOL_VERSION = 4;

export const LIMITS = {
  MIN_PLAYERS: 3,
  MAX_PLAYERS: 6,
  MAX_ROOMS: num(process.env.MAX_ROOMS, 2000),
  MAX_CONNECTIONS_PER_IP: num(process.env.MAX_CONNECTIONS_PER_IP, 30),
  NICK_MIN: 2,
  NICK_MAX: 16,
  CLUE_MIN: 2,
  CLUE_MAX: 24,
  GUESS_MAX: 40,
  CHAT_MAX: 200,
  CHAT_HISTORY: 80,
  CODE_LENGTH: 6,
  // Sala cheia + jogador desconectado há mais que isso no lobby => vaga liberada.
  STALE_PLAYER_MS: 2 * 60_000,
  // Tamanho máximo de um pacote Socket.IO (bytes). Protege contra payloads gigantes.
  MAX_PAYLOAD_BYTES: 4 * 1024,
};

// Configurações que o host pode alterar (valores permitidos).
// `categories` é validada à parte (lista de chaves do words.json).
export const SETTINGS_OPTIONS = {
  impostorCount: [1, 2],
  impostorMode: ['noWord', 'similar'],
  // Ajuda do impostor (modo sem palavra): none = nada; letters = quantas letras a
  // palavra tem. O tema NUNCA é revelado (ver settingsFor em room.js).
  impostorHint: ['none', 'letters'],
  // Como o grupo joga: "text" = pistas digitadas no app; "call" = "Estamos em
  // chamada": pistas faladas (botão "Já falei") e conversa por voz.
  playMode: ['text', 'call'],
  clueRounds: [1, 2], // voltas de pistas sugeridas antes de cada discussão
  // Só no modo texto: "chat" = chat no app; "call" = conversa por voz (chat desligado).
  discussionMode: ['chat', 'call'],
  anonymousVotes: [false, true],
  targetScore: [0, 10, 15, 20], // 0 = sem limite; senão quem chegar primeiro vence a partida
};

export const DEFAULT_SETTINGS = {
  categories: ['geral'],
  impostorCount: 1,
  impostorMode: 'noWord',
  impostorHint: 'none',
  playMode: 'text',
  clueRounds: 1,
  discussionMode: 'chat',
  anonymousVotes: false,
  targetScore: 0,
};

export const MAX_CATEGORIES_SELECTED = 40;

// Voto em "pular" (ninguém). Não colide com ids de jogador (12 caracteres hex).
export const SKIP_VOTE = 'skip';

// Reações rápidas (emojis que flutuam na tela de todo mundo).
export const REACTIONS = ['😂', '🤔', '🤨', '😱', '🤡', '👏'];

// Memória de palavras já vistas: cada celular manda até SEEN_PER_PLAYER códigos
// (5 caracteres cada); a sala junta os de todo mundo até SEEN_PER_ROOM.
export const SEEN_PER_PLAYER = 600;
export const SEEN_PER_ROOM = 5000;

export const RANDOM_CATEGORY = 'aleatoria';

export const AVATARS = [
  '🦊', '🐼', '🐸', '🐙', '🦁', '🐯', '🐵', '🦄',
  '🤖', '👽', '🥷', '🤠', '🧙', '🧛', '🧑‍🚀', '🧑‍🎨',
];

// Cor de destaque de cada "assento" da sala (atribuída na entrada).
export const SEAT_COLORS = ['#ff4fa3', '#22d3ee', '#a3e635', '#fbbf24', '#a78bfa', '#fb7185'];

export const SCORING = {
  GROUP_CATCHES: 2, // cada inocente
  IMPOSTOR_ESCAPES: 3, // cada impostor
  IMPOSTOR_STEALS: 2, // impostor eliminado que adivinha a palavra
};

// Rate limit por socket: capacidade do "balde" e recarga por segundo.
export const RATE_LIMITS = {
  default: { capacity: 20, refillPerSec: 10 },
  chat: { capacity: 5, refillPerSec: 0.8 },
  create: { capacity: 3, refillPerSec: 0.05 },
  join: { capacity: 6, refillPerSec: 0.5 },
  reaction: { capacity: 5, refillPerSec: 2 },
};

// Após tantas violações de rate limit/payload inválido o socket é desconectado.
export const MAX_ABUSE_STRIKES = 60;
