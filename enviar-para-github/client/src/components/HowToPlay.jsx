import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useI18n } from '../i18n/react.jsx';
import { cx } from './ui.jsx';

const STEPS = [
  { icon: '🃏', titleKey: 'howTo.cardTitle', textKey: 'howTo.cardText' },
  { icon: '💬', titleKey: 'howTo.clueTitle', textKey: 'howTo.clueText' },
  { icon: '🕵️', titleKey: 'howTo.talkTitle', textKey: 'howTo.talkText' },
  { icon: '🗳️', titleKey: 'howTo.voteTitle', textKey: 'howTo.voteText' },
];

export function HowToPlay({ className, defaultOpen = false }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={cx('glass rounded-3xl', className)}>
      <button
        type="button"
        className="flex min-h-13 w-full items-center justify-between gap-3 px-5 py-3 text-left font-display text-lg tracking-wide text-ink-100 uppercase"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{t('howTo.title')}</span>
        <motion.span animate={{ rotate: open ? 180 : 0 }} aria-hidden="true">⌄</motion.span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.ol
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden px-5"
          >
            {STEPS.map(({ icon, titleKey, textKey }, i) => (
              <li key={titleKey} className="flex gap-3 pb-4">
                <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-white/8 text-xl" aria-hidden="true">{icon}</span>
                <div>
                  <p className="font-extrabold text-white">{i + 1}. {t(titleKey)}</p>
                  <p className="text-sm text-ink-200">{t(textKey)}</p>
                </div>
              </li>
            ))}
            <li className="pb-4 text-sm text-ink-300">{t('howTo.points')}</li>
          </motion.ol>
        )}
      </AnimatePresence>
    </div>
  );
}
