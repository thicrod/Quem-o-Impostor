// Seletor de temas (vários ao mesmo tempo), só para o host: ninguém mais recebe os
// temas escolhidos. O servidor sorteia um deles a cada jogo, sem repetir palavras.

import { useState } from 'react';
import { motion } from 'motion/react';
import { themeName } from '../i18n/index.js';
import { useI18n } from '../i18n/react.jsx';
import { playSound } from '../lib/sound.js';
import { Button, cx } from './ui.jsx';
import { Modal } from './Shell.jsx';

const wordsIn = (theme, lang) => theme.counts[lang] ?? 0;

/** Resumo dos temas escolhidos (emoji, título e linha de apoio). */
function themesSummary(themes, value, t) {
  const selected = themes.filter((c) => value.includes(c.key));
  const all = selected.length === 0 || selected.length === themes.length;
  const words = (all ? themes : selected).reduce((n, c) => n + wordsIn(c, t.lang), 0).toLocaleString(t.lang);
  if (all) return { emoji: '🎲', title: t('themes.all'), sub: t('themes.allSub', { n: themes.length, words }) };
  if (selected.length === 1) {
    return { emoji: selected[0].emoji, title: themeName(selected[0], t), sub: t('themes.words', { words }) };
  }
  const names = selected.length <= 3
    ? selected.map((c) => `${c.emoji} ${themeName(c, t)}`).join(', ')
    : selected.map((c) => c.emoji).join(' ');
  return { emoji: '🎲', title: t('themes.several', { n: selected.length }), sub: t('themes.severalSub', { names, words }) };
}

export function CategoryPicker({ categories, value, onChange }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const summary = themesSummary(categories, value, t);
  const allKeys = categories.map((c) => c.key);

  const toggle = (key) => {
    playSound('click');
    setDraft((d) => (d.includes(key) ? d.filter((k) => k !== key) : [...d, key]));
  };

  const save = () => {
    onChange(draft);
    setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => { setDraft(value); setOpen(true); }}
        className="flex min-h-14 w-full min-w-0 items-center gap-3 rounded-2xl border-2 border-white/15 bg-ink-950/50 px-4 py-2 text-left transition-colors hover:border-sky-400/60"
        aria-haspopup="dialog"
        aria-label={t('themes.button', { title: summary.title })}
      >
        <span className="text-3xl" aria-hidden="true">{summary.emoji}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-display text-xl text-white">{summary.title}</span>
          <span className="block truncate text-xs font-bold text-ink-300">{summary.sub}</span>
        </span>
        <span className="shrink-0 text-sky-400" aria-hidden="true">{t('themes.change')}</span>
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('themes.pickTitle')}
        wide
        actions={(
          <div className="grid grid-cols-[1fr_2fr] gap-3">
            <Button variant="ghost" size="md" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
            <Button size="md" onClick={save} disabled={draft.length === 0}>
              {draft.length === 0 ? t('themes.pickOne') : t('themes.save', { n: draft.length })}
            </Button>
          </div>
        )}
      >
        <p className="text-sm">{t('themes.pickText')}</p>
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={() => { playSound('click'); setDraft(allKeys); }}
            className="min-h-10 rounded-full border border-sky-400/40 bg-sky-400/10 px-3 text-sm font-extrabold text-sky-400"
          >
            {t('themes.selectAll')}
          </button>
          <button
            type="button"
            onClick={() => { playSound('click'); setDraft([]); }}
            className="min-h-10 rounded-full border border-white/15 bg-white/5 px-3 text-sm font-extrabold text-ink-200"
          >
            {t('themes.clear')}
          </button>
        </div>
        <div className="-mx-1 mt-3 grid max-h-[46dvh] grid-cols-2 gap-2 overflow-y-auto px-1 py-1 sm:grid-cols-3">
          {categories.map((c) => {
            const on = draft.includes(c.key);
            return (
              <motion.button
                key={c.key}
                type="button"
                role="checkbox"
                aria-checked={on}
                whileTap={{ scale: 0.95 }}
                onClick={() => toggle(c.key)}
                className={cx(
                  'relative flex min-h-16 flex-col items-center justify-center rounded-2xl border-2 px-2 py-2 text-center transition-colors',
                  on ? 'border-hot-400 bg-hot-500/15' : 'border-white/10 bg-white/5 hover:border-white/30',
                )}
              >
                {on && (
                  <span className="absolute top-1 right-1.5 grid size-5 place-items-center rounded-full bg-hot-500 text-[11px] font-black text-white" aria-hidden="true">
                    ✓
                  </span>
                )}
                <span className="text-2xl" aria-hidden="true">{c.emoji}</span>
                <span className="text-sm leading-tight font-extrabold text-white">{themeName(c, t)}</span>
                <span className="text-[11px] font-bold text-ink-300">{t('themes.words', { words: wordsIn(c, t.lang) })}</span>
              </motion.button>
            );
          })}
        </div>
      </Modal>
    </>
  );
}
