// O host dita o ritmo: nenhuma fase avança sozinha. Estas peças mostram os botões
// para o host e, para os outros, quem está no comando.

import { useState } from 'react';
import { Rich, useI18n } from '../i18n/react.jsx';
import { useGame, useRoom } from '../hooks/useGame.jsx';
import { Button, cx } from './ui.jsx';
import { Modal } from './Shell.jsx';

/** Roda uma ação do host mostrando qual botão está carregando e o erro, se houver. */
export function useHostAction() {
  const { actions } = useGame();
  const [busy, setBusy] = useState(null);
  const run = async (key, action) => {
    setBusy(key);
    const res = await action();
    setBusy(null);
    if (!res.ok) actions.toastError(res);
    return res.ok;
  };
  return { busy, run };
}

/** "👑 João decide quando avançar" (para quem não é host). Se ele caiu, explica a espera. */
export function WaitingForHost({ k, className }) {
  const { players } = useRoom();
  const host = players.find((p) => p.isHost);
  return (
    <p className={cx('glass rounded-2xl px-4 py-3 text-center text-sm font-bold text-ink-200', className)} role="status">
      <Rich k={host?.connected === false ? 'host.offline' : k ?? 'host.decides'} vars={{ name: host?.nickname ?? '…' }} />
    </p>
  );
}

/** Caixa com os botões do host. `note` = uma linha sobre a situação ("Todo mundo votou!"). */
export function HostPanel({ note, children, className }) {
  const { t } = useI18n();
  return (
    <section
      aria-label={t('host.controls')}
      className={cx('rounded-3xl border border-sun-400/45 bg-ink-900/95 p-2.5 shadow-[0_18px_40px_-18px_rgb(0_0_0/0.75)]', className)}
    >
      <p className="mb-2 text-center text-xs font-extrabold text-sun-400" role="status">{note ?? t('host.youControl')}</p>
      <div className="grid gap-2">{children}</div>
    </section>
  );
}

/** Rodapé fixo, ao alcance do polegar. */
export function BottomBar({ children, className }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20">
      <div className="h-7 bg-gradient-to-t from-ink-950 to-transparent" aria-hidden="true" />
      <div className="pointer-events-auto bg-ink-950 px-4 safe-bottom">
        <div className={cx('mx-auto grid max-w-md gap-2', className)}>{children}</div>
      </div>
    </div>
  );
}

/** Pergunta antes de avançar quando ainda falta gente (ou quando não tem volta). */
export function ConfirmStep({ open, title, children, confirmLabel, cancelLabel, busy, onConfirm, onClose }) {
  const { t } = useI18n();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      actions={(
        <>
          <Button size="md" loading={busy} onClick={onConfirm}>{confirmLabel ?? t('host.goAnyway')}</Button>
          <Button variant="ghost" size="md" onClick={onClose}>{cancelLabel ?? t('host.wait')}</Button>
        </>
      )}
    >
      {children}
    </Modal>
  );
}
