// Escolha de idioma. É pessoal: muda só o que aparece neste aparelho.

import { LANGUAGES } from '../i18n/index.js';
import { useI18n } from '../i18n/react.jsx';
import { setPref } from '../lib/prefs.js';
import { playSound } from '../lib/sound.js';
import { cx } from './ui.jsx';

/** `compact` = "PT | EN" (tela inicial e tutorial); senão, bandeira + nome (Ajustes). */
export function LanguagePicker({ compact = false, className }) {
  const { t, lang } = useI18n();
  return (
    <div
      role="radiogroup"
      aria-label={t('language.title')}
      className={cx(
        'flex border border-white/12 bg-white/6',
        compact ? 'h-11 rounded-2xl' : 'gap-1 rounded-2xl p-1',
        className,
      )}
    >
      {LANGUAGES.map((l) => {
        const active = l.code === lang;
        return (
          <button
            key={l.code}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={l.name}
            lang={l.code}
            onClick={() => {
              if (active) return;
              setPref('lang', l.code);
              playSound('click');
            }}
            className={cx(
              'font-extrabold transition-colors',
              compact ? 'h-full min-w-11 rounded-2xl px-2 text-xs' : 'flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl px-3 text-sm',
              active ? 'bg-gradient-to-b from-sky-400 to-sky-500 text-ink-950' : 'text-ink-200 hover:text-white',
            )}
          >
            {compact ? l.short : (
              <>
                <span className="text-lg" aria-hidden="true">{l.flag}</span>
                {l.name}
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
