// "Destaques da sala": títulos divertidos calculados das estatísticas da sessão.

import { motion } from 'motion/react';
import { useI18n } from '../i18n/react.jsx';
import { Avatar } from './ui.jsx';

// Título e frase de cada destaque: awards.<key> e awards.<key>Text nos arquivos de idioma.
const AWARDS = [
  { key: 'matchesWon', icon: '👑', value: (s) => s.matchesWon },
  { key: 'detective', icon: '🕵️', value: (s) => s.impostorsFound },
  { key: 'disguise', icon: '🎭', value: (s) => s.escapes },
  { key: 'thief', icon: '🦹', value: (s) => s.steals },
  { key: 'scapegoat', icon: '🐑', value: (s) => s.framed ?? 0 },
  { key: 'sus', icon: '😈', value: (s) => s.timesImpostor },
];

/** Quem lidera cada destaque (empates: todos que empataram, até 3). */
export function computeAwards(players) {
  const list = [];
  for (const award of AWARDS) {
    const best = Math.max(0, ...players.map((p) => award.value(p.stats)));
    if (best < 1) continue;
    const all = players.filter((p) => award.value(p.stats) === best);
    list.push({ ...award, best, winners: all.slice(0, 3), extra: Math.max(0, all.length - 3) });
  }
  return list;
}

export function Awards({ players, meId }) {
  const { t } = useI18n();
  const awards = computeAwards(players);
  if (awards.length === 0) return null;
  return (
    <section aria-label={t('awards.title')}>
      <h2 className="mb-3 font-display text-lg tracking-wide text-ink-200 uppercase">{t('awards.title')}</h2>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {awards.map((a, i) => (
          <motion.li
            key={a.key}
            initial={{ opacity: 0, y: 14, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ delay: 0.1 + i * 0.07, type: 'spring', stiffness: 300, damping: 20 }}
            className="flex flex-col items-center gap-1 rounded-2xl border border-white/10 bg-white/5 px-2 py-3 text-center"
          >
            <span className="text-3xl" aria-hidden="true">{a.icon}</span>
            <span className="font-display text-base leading-tight text-sun-400">{t(`awards.${a.key}`)}</span>
            <span className="flex -space-x-1.5">
              {a.winners.map((p) => <Avatar key={p.id} player={p} size="xs" />)}
            </span>
            <span className="line-clamp-2 w-full text-sm leading-tight font-extrabold break-words text-white">
              {a.winners.map((p) => (p.id === meId ? t('common.you') : p.nickname)).join(', ')}
              {a.extra > 0 && <span className="text-ink-300"> +{a.extra}</span>}
            </span>
            <span className="text-[11px] font-bold text-ink-300">{t(`awards.${a.key}Text`, { count: a.best })}</span>
          </motion.li>
        ))}
      </ul>
    </section>
  );
}
