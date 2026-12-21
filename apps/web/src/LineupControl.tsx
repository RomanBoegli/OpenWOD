import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { DeviceLineup, Role } from './lineup';
import { ATHLETES_HREF } from './router';
import { Icon } from './Icon';
import shared from './App.module.css';
import styles from './LineupControl.module.css';

/** The lineup in a few words: "Anna · Ben", "Anna" for one lane, and a question while nobody is picked. */
export function lineupText({ lineup }: Pick<DeviceLineup, 'lineup'>, pair: boolean): string {
  const A = lineup.A?.name, B = pair ? lineup.B?.name : undefined;
  if (!A && !B) return 'Who trains?';
  return pair ? `${A ?? 'Nobody'} · ${B ?? 'nobody'}` : A!;
}

/**
 * Who trains, beside Start (UI-36): the device's lineup in one button, and a tap on it opens the lanes to pick from.
 * A pick is taken at once and remembered on this device; there is nothing to save. Start itself stays one tap, and
 * the session it starts takes the lineup as it stands then. Without athletes there is no control at all.
 */
export function LineupControl({ device, pair, compact, className = '' }: { device: DeviceLineup; pair: boolean; /** On a library card: the names alone, cut where the card ends. */ compact?: boolean; /** Where the screen it stands on places it. */ className?: string }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (open && dialog.current && !dialog.current.open) dialog.current.showModal(); }, [open]);
  if (!device.athletes.length) return null;
  const text = lineupText(device, pair);
  const lane = (role: Role) => {
    const picked = device.lineup[role]?.id;
    return <div className={styles.lane} role="group" aria-label={`Lane ${role}`}>
      <span className={styles.laneName}><span className={shared.athleteBadge}>{role}</span>{pair ? `Lane ${role}` : 'Trains'}</span>
      <div className={styles.choices}>
        {device.athletes.map(athlete => <button key={athlete.id} type="button" className={styles.choice} aria-pressed={picked === athlete.id} onClick={() => device.set(role, athlete.id)}>{athlete.name}</button>)}
        <button type="button" className={styles.choice} data-nobody aria-pressed={picked === undefined} onClick={() => device.set(role, undefined)}>Nobody</button>
      </div>
    </div>;
  };
  return <>
    <button type="button" className={`${shared.quietButton} ${styles.control} ${className}`} data-compact={compact || undefined} data-unset={!device.lineup.A && !(pair && device.lineup.B) || undefined} aria-label={`Who trains: ${text.replace(' · ', ' and ')}`} title="Who trains" onClick={() => setOpen(true)}><Icon name={pair ? 'users' : 'user'} size={compact ? 15 : 17} /><span>{text}</span></button>
    {/* Outside the card or the row it was opened from: a tap inside it is no tap on that card, and nothing there moves with it. */}
    {open && createPortal(<dialog ref={dialog} className={shared.dialog} aria-labelledby="lineup-title" onClose={() => setOpen(false)} onClick={event => { event.stopPropagation(); if (event.target === dialog.current) dialog.current?.close(); }}>
      <h2 id="lineup-title">Who trains</h2>
      <div className={styles.lanes}>{lane('A')}{pair && lane('B')}</div>
      <p className={styles.note}>Remembered on this device. A session keeps who trained from its start. <a href={ATHLETES_HREF} onClick={() => dialog.current?.close()}>Athletes</a></p>
      <div className={shared.dialogActions}><button type="button" className={shared.primaryButton} onClick={() => dialog.current?.close()}>Done</button></div>
    </dialog>, document.body)}
  </>;
}
