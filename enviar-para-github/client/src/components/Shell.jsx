// Peças da "moldura" do jogo: barra superior, toasts, overlay de reconexão,
// modal de confirmação, espiar a própria carta e região aria-live.

import { useEffect, useState, useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useI18n } from '../i18n/react.jsx';
import { useGame, useRoom } from '../hooks/useGame.jsx';
import { canPeek } from '../lib/card.js';
import { isSoundEnabled, onSoundChange, playSound, setSoundEnabled } from '../lib/sound.js';
import { Avatar, Button, Chip, IconButton, Spinner, cx } from './ui.jsx';
import { SettingsButton } from './SettingsSheet.jsx';
import { ImpostorHint } from './ImpostorHint.jsx';
import { BigWord } from './SecretWord.jsx';

export function Logo({ size = 'md' }) {
  const s = size === 'lg' ? 92 : size === 'sm' ? 36 : 56;
  return (
    <svg width={s} height={s} viewBox="0 0 64 64" aria-hidden="true" className="drop-shadow-[0_10px_25px_color-mix(in_srgb,var(--color-hot-500)_45%,transparent)]">
      <defs>
        <linearGradient id="logo-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--color-hot-400)' }} />
          <stop offset="0.55" style={{ stopColor: 'var(--color-hot-500)' }} />
          <stop offset="1" style={{ stopColor: 'var(--color-grape-500)' }} />
        </linearGradient>
      </defs>
      <path
        d="M4 26c0-6 6-10 13-10 6 0 11 3 15 6 4-3 9-6 15-6 7 0 13 4 13 10 0 12-8 21-17 21-5 0-8-2-11-6-3 4-6 6-11 6C12 47 4 38 4 26z"
        fill="url(#logo-g)"
      />
      <ellipse cx="20" cy="30" rx="6.5" ry="4.8" style={{ fill: 'var(--color-ink-900)' }} />
      <ellipse cx="44" cy="30" rx="6.5" ry="4.8" style={{ fill: 'var(--color-ink-900)' }} />
      <circle cx="22" cy="29.5" r="2" style={{ fill: 'var(--color-sky-400)' }} />
      <circle cx="46" cy="29.5" r="2" style={{ fill: 'var(--color-sky-400)' }} />
      <path d="M26 41q6 3 12 0" strokeWidth="2.5" fill="none" strokeLinecap="round" style={{ stroke: 'var(--color-ink-900)' }} />
    </svg>
  );
}

export function SoundToggle({ className }) {
  const { t } = useI18n();
  const enabled = useSyncExternalStore(onSoundChange, isSoundEnabled);
  return (
    <IconButton
      label={t(enabled ? 'sound.on' : 'sound.off')}
      active={enabled}
      className={className}
      onClick={() => {
        setSoundEnabled(!enabled);
        if (!enabled) setTimeout(() => playSound('click'), 30);
      }}
    >
      <span aria-hidden="true">{enabled ? '🔊' : '🔇'}</span>
    </IconButton>
  );
}

export function Modal({ open, onClose, title, children, actions, wide = false }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 grid place-items-end bg-ink-950/70 p-4 backdrop-blur-sm sm:place-items-center"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className={cx('glass-strong max-h-[92dvh] w-full overflow-y-auto rounded-3xl p-5 safe-bottom', wide ? 'max-w-lg' : 'max-w-sm')}
            initial={{ y: 40, scale: 0.96 }}
            animate={{ y: 0, scale: 1 }}
            exit={{ y: 40, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="font-display text-2xl text-white">{title}</h2>
            <div className="mt-2 text-ink-200">{children}</div>
            <div className="mt-5 grid gap-3">{actions}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Botão "minha carta": para espiar a própria palavra depois de guardar a carta. */
export function MyCardPeek() {
  const { t } = useI18n();
  const room = useRoom();
  const [open, setOpen] = useState(false);
  const card = room?.you?.card;
  if (!canPeek(room)) return null;
  const impostor = card.role === 'impostor';
  return (
    <>
      <IconButton label={t('topbar.myCard')} onClick={() => setOpen(true)}>
        <span aria-hidden="true">🃏</span>
      </IconButton>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('topbar.myCardTitle')}
        actions={<Button variant="ghost" size="md" onClick={() => setOpen(false)}>{t('topbar.hide')}</Button>}
      >
        <div className={cx('mt-2 rounded-2xl border-2 p-4 text-center', impostor ? 'border-bad-400/60 bg-bad-500/10' : 'border-good-400/60 bg-good-500/10')}>
          <p className={cx('font-display text-xl', impostor ? 'text-bad-400' : 'text-good-400')}>
            {impostor ? '🔴' : '🟢'} {t(impostor ? 'common.impostor' : 'common.innocent')}
          </p>
          {card.word && <BigWord text={card.word} max={1.875} className="mt-1" />}
          {impostor && <ImpostorHint card={card} className="mt-2" />}
        </div>
      </Modal>
    </>
  );
}

/** O host escolhe quem assume o controle (útil se ele precisar sair ou largar o celular). */
function PassHostModal({ open, onClose }) {
  const { t } = useI18n();
  const room = useRoom();
  const { actions } = useGame();
  const [busy, setBusy] = useState(null);
  const others = room.players.filter((p) => p.connected && p.id !== room.you.id);
  const pass = async (player) => {
    setBusy(player.id);
    const res = await actions.makeHost(player.id);
    setBusy(null);
    if (!res.ok) actions.toastError(res);
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('topbar.passHostTitle')}
      actions={<Button variant="ghost" size="md" onClick={onClose}>{t('common.cancel')}</Button>}
    >
      <p>{others.length ? t('topbar.passHostText') : t('topbar.passHostNobody')}</p>
      <ul className="mt-3 grid gap-2">
        {others.map((p) => (
          <li key={p.id}>
            <Button variant="ghost" size="md" block className="justify-start normal-case" loading={busy === p.id} disabled={Boolean(busy)} onClick={() => pass(p)}>
              <Avatar player={p} size="sm" /> <span className="truncate">{p.nickname}</span>
            </Button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

export function TopBar() {
  const { t } = useI18n();
  const room = useRoom();
  const { actions } = useGame();
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [passingHost, setPassingHost] = useState(false);
  if (!room) return null;
  const midGame = Boolean(room.game) && room.phase !== 'result';
  const hostMidGame = midGame && room.you.isHost;
  return (
    <header className="safe-top sticky top-0 z-30 -mx-4 mb-2 px-4 pb-3">
      {/* Sombra atrás da barra. Em telas largas as pontas somem aos poucos, para não virar uma caixa escura. */}
      <div
        className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-b from-ink-950/95 via-ink-950/80 to-transparent sm:[mask-image:linear-gradient(90deg,transparent,#000_12%,#000_88%,transparent)]"
        aria-hidden="true"
      />
      <div className="flex items-center gap-2">
        <Chip tone="default" className="font-mono text-[13px] normal-case tracking-[0.18em]" title={t('topbar.codeTitle')}>
          <span aria-hidden="true">#</span>
          <span className="sr-only">{t('topbar.room')} </span>
          {room.code}
        </Chip>
        <div className="ml-auto flex items-center gap-2">
          <MyCardPeek />
          <SettingsButton />
          <IconButton label={t('topbar.leave')} onClick={() => setConfirmLeave(true)}>
            <span aria-hidden="true">🚪</span>
          </IconButton>
        </div>
      </div>
      <Modal
        open={confirmLeave}
        onClose={() => setConfirmLeave(false)}
        title={t(hostMidGame ? 'topbar.hostTitle' : 'topbar.leaveTitle')}
        actions={(
          <>
            {hostMidGame && (
              <>
                <Button variant="gold" size="md" onClick={() => { setConfirmLeave(false); setPassingHost(true); }}>
                  👑 {t('topbar.passHost')}
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  onClick={async () => {
                    setConfirmLeave(false);
                    const res = await actions.cancelGame();
                    if (!res.ok) actions.toastError(res);
                  }}
                >
                  ⏹️ {t('topbar.cancelGame')}
                </Button>
              </>
            )}
            <Button variant="danger" size="md" onClick={() => { setConfirmLeave(false); actions.leaveRoom(); }}>
              {t('topbar.leave')}
            </Button>
            <Button variant="ghost" size="md" onClick={() => setConfirmLeave(false)}>{t('topbar.stay')}</Button>
          </>
        )}
      >
        {t(hostMidGame ? 'topbar.leaveTextHost' : midGame ? 'topbar.leaveTextGame' : 'topbar.leaveText')}
      </Modal>
      <PassHostModal open={passingHost} onClose={() => setPassingHost(false)} />
    </header>
  );
}

const TOAST_TONES = {
  info: 'border-sky-400/40',
  join: 'border-good-400/50',
  leave: 'border-white/20',
  host: 'border-sun-400/60',
  warn: 'border-sun-400/50',
  error: 'border-bad-400/60',
};

export function Toasts() {
  const { state, actions } = useGame();
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[max(64px,calc(env(safe-area-inset-top)+56px))] z-40 flex flex-col items-center gap-2 px-4" aria-live="polite">
      <AnimatePresence initial={false}>
        {state.toasts.map((toast) => (
          <ToastItem key={toast.id} toast={toast} dismiss={actions.dismissToast} />
        ))}
      </AnimatePresence>
    </div>
  );
}

function ToastItem({ toast, dismiss }) {
  useEffect(() => {
    const id = setTimeout(() => dismiss(toast.id), toast.kind === 'error' ? 4500 : 3000);
    return () => clearTimeout(id);
  }, [toast.id, toast.kind, dismiss]);
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: -16, scale: 0.95 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -12, scale: 0.95 }}
      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
      className={cx('glass-strong pointer-events-auto max-w-sm rounded-2xl border-l-4 px-4 py-2.5 text-sm font-bold text-white', TOAST_TONES[toast.kind] || TOAST_TONES.info)}
      role={toast.kind === 'error' ? 'alert' : 'status'}
      onClick={() => dismiss(toast.id)}
    >
      {toast.text}
    </motion.div>
  );
}

export function ConnectionOverlay() {
  const { t } = useI18n();
  const { state, actions } = useGame();
  const show = Boolean(state.room) && state.connection !== 'online';
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          className="fixed inset-0 z-[60] grid place-items-center bg-ink-950/80 p-6 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          role="alertdialog"
          aria-label={t('connection.reconnecting')}
        >
          <div className="glass-strong w-full max-w-xs rounded-3xl p-6 text-center">
            <Spinner className="size-10 text-sky-400" />
            <p className="mt-4 font-display text-2xl text-white">{t('connection.reconnecting')}</p>
            <p className="mt-1 text-sm text-ink-200">{t('connection.reconnectingText')}</p>
            {state.connection === 'offline' && (
              <Button className="mt-4" size="md" variant="secondary" block onClick={actions.reconnectNow}>
                {t('connection.retryNow')}
              </Button>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Anuncia mudanças importantes para leitores de tela. */
export function LiveAnnouncer({ message }) {
  return (
    <div className="sr-only" aria-live="assertive" aria-atomic="true">
      {message}
    </div>
  );
}

export function SpectatorBanner() {
  const { t } = useI18n();
  return (
    <div className="mb-3 rounded-2xl border border-sky-400/40 bg-sky-400/10 px-4 py-2.5 text-center text-sm font-bold text-sky-400" role="status">
      {t('players.spectator')}
    </div>
  );
}
