import { useEffect, useRef, useState, type ReactNode } from 'react';
import styles from './App.module.css';

interface ConfirmDialogProps {
  open: boolean; title: string; children: ReactNode; confirmLabel: string; cancelLabel?: string;
  /** May return a promise: the confirming button then waits for it, so a second tap never runs the action twice. */
  onConfirm: () => void | Promise<unknown>;
  onClose: () => void;
}

/** A native modal dialog with one confirming and one dismissing action. */
export function ConfirmDialog({ open, title, children, confirmLabel, cancelLabel = 'Cancel', onConfirm, onClose }: ConfirmDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const confirm = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try { await onConfirm(); } finally { running.current = false; setBusy(false); }
  };
  const id = useRef(`confirm-${Math.random().toString(36).slice(2)}`);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={id.current} onClose={onClose}>
    <h2 id={id.current}>{title}</h2>
    {children}
    <div className={styles.dialogActions}><button className={styles.quietButton} onClick={onClose}>{cancelLabel}</button><button className={styles.primaryButton} onClick={() => void confirm()} disabled={busy}>{confirmLabel}</button></div>
  </dialog>;
}
