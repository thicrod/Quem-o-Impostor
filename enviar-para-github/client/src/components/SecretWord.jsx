import { splitNote } from '../lib/format.js';
import { wordSize } from '../lib/card.js';
import { cx } from './ui.jsx';

/**
 * A palavra da carta. Quando ela tem mais de um sentido, vem com uma nota em letra
 * menor — "Cruzeiro (time)" —, porque ninguém vê o tema da palavra.
 */
export function SecretWord({ text }) {
  const { word, note } = splitNote(text);
  if (!note) return word;
  return (
    <>
      {word} <span className="text-[0.5em] text-ink-200">{note}</span>
    </>
  );
}

/** A palavra em destaque: letra de até `max` rem, menor só se for preciso para caber na largura. */
export function BigWord({ text, max, className, ...props }) {
  return (
    <div className="@container w-full">
      <p className={cx('font-display leading-[1.05] wrap-anywhere text-white', className)} style={{ fontSize: wordSize(text, max) }} {...props}>
        <SecretWord text={text} />
      </p>
    </div>
  );
}
