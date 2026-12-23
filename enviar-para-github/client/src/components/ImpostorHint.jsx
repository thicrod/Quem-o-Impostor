// O que o impostor sabe. Nunca o tema: no máximo o "formato" da palavra (quantas
// letras), se o host ligar essa ajuda. O servidor só manda isso para ele.

import { Rich, useI18n } from '../i18n/react.jsx';
import { cx } from './ui.jsx';

const total = (shape) => shape.reduce((a, b) => a + b, 0);

/** Quadradinhos com o nº de letras de cada parte da palavra ("Pão de queijo" → 3 · 2 · 6). */
function WordShape({ shape }) {
  const { t } = useI18n();
  const written = shape.join(' + ');
  const label = t('card.lettersLabel', { shape: written });
  if (total(shape) > 16) {
    return <p className="font-display text-xl text-white" aria-label={label}>{t('card.letters', { shape: written })}</p>;
  }
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5" role="img" aria-label={label}>
      {shape.map((n, i) => (
        <span key={i} className="flex gap-1">
          {Array.from({ length: n }, (_, j) => (
            <span key={j} className="block h-5 w-3.5 rounded-[5px] border-b-[3px] border-sun-400 bg-white/10" />
          ))}
        </span>
      ))}
    </div>
  );
}

export function ImpostorHint({ card, className }) {
  const { t } = useI18n();
  if (card?.role !== 'impostor') return null;
  if (card.word) return <p className={cx('text-sm text-ink-200', className)}><Rich k="card.impostorSimilar" /></p>;
  if (!card.shape) return <p className={cx('text-sm text-ink-200', className)}>{t('card.impostorTip')}</p>;
  return (
    <div className={cx('grid gap-2 text-sm text-ink-200', className)}>
      <p>{t('card.impostorLetters')}</p>
      <div className="rounded-2xl bg-white/8 px-3 py-2.5">
        <WordShape shape={card.shape} />
        <p className="mt-1.5 text-xs font-bold text-sun-400">{t('card.lettersTotal', { count: total(card.shape) })}</p>
      </div>
    </div>
  );
}
