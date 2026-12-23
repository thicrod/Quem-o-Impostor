export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;

/** Deixa só caracteres válidos de código, em maiúsculas (códigos não usam 0/O/1/I). */
export function cleanCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .split('')
    .filter((ch) => CODE_ALPHABET.includes(ch))
    .join('')
    .slice(0, CODE_LENGTH);
}

export const isValidCode = (code) => code.length === CODE_LENGTH && [...code].every((c) => CODE_ALPHABET.includes(c));

export function normalize(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

/** "Cruzeiro (time)" -> { word: 'Cruzeiro', note: '(time)' }. A nota só explica o sentido. */
export function splitNote(text) {
  const [, word, note] = /^(.*\S)\s*(\([^()]*\))\s*$/.exec(text ?? '') ?? [null, text ?? '', ''];
  return { word, note };
}

export function roomLink(code) {
  return `${window.location.origin}/?sala=${code}`;
}

export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* cai no fallback */
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    el.remove();
    return ok;
  } catch {
    return false;
  }
}

export const canShare = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

export async function shareRoom(code, t) {
  const url = roomLink(code);
  if (canShare()) {
    try {
      await navigator.share({ title: t('app.name'), text: t('share.text', { code }), url });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
    }
  }
  return (await copyText(url)) ? 'copied' : 'failed';
}

/** Lista de nomes ("Ana, Pedro"). */
export const joinNames = (players) => players.map((p) => p?.nickname).filter(Boolean).join(', ');
