import { useEffect, useRef } from 'react';
import { Icon } from './Icon';
import type { Release } from './release-notice';
import app from './App.module.css';
import styles from './ReleaseDialog.module.css';

interface ReleaseDialogProps {
  /** The release to tell of, or nothing while there is nothing to tell. */
  release?: Release;
  /** What the household server runs. */
  running?: string;
  /** Dismiss: not again for this release. Later: again in three days, which closing the dialog any other way means too. */
  onAnswer: (answer: 'dismiss' | 'later') => void;
}

/**
 * A newer release is out (UI-40). The page cannot update the server, so the dialog says what is out, leads to the
 * release's notes and takes one of two answers. The app shell decides when it may open (App.tsx): never in the training
 * view, and never under a hand that is typing.
 */
export function ReleaseDialog({ release, running, onAnswer }: ReleaseDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const notes = useRef<HTMLAnchorElement>(null);
  // One answer per opening: a button's answer closes the dialog, and that closing is no second answer.
  const answered = useRef(false);
  const answer = (kind: 'dismiss' | 'later') => { if (answered.current) return; answered.current = true; onAnswer(kind); };
  // What it last told of stays written while it closes.
  const shown = useRef(release);
  if (release) shown.current = release;
  const told = shown.current;
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (release && !element.open) {
      answered.current = false;
      element.showModal();
      // The way to the notes has the focus, so a key pressed too soon answers nothing for good.
      notes.current?.focus();
    }
    if (!release && element.open) { answered.current = true; element.close(); }
  }, [release]);
  return <dialog ref={dialog} className={app.dialog} aria-labelledby="release-title" onClose={() => answer('later')}>
    {told && <>
      <h2 id="release-title">OpenWOD {told.version} is out</h2>
      <p className={styles.versions} aria-label={running ? `From version ${running} to ${told.version}` : `Version ${told.version}`}>{running && <><span>v{running}</span><Icon name="arrow" size={15} /></>}<span data-new="">v{told.version}</span></p>
      <p>{running ? `This household’s server runs ${running}. ` : ''}It is updated where it is deployed, not from this page.</p>
      <div className={app.dialogActions}>
        <button className={app.quietButton} onClick={() => answer('dismiss')}>Dismiss</button>
        <button className={app.quietButton} onClick={() => answer('later')}>Remind me later</button>
        <a ref={notes} className={app.primaryButton} href={told.url} target="_blank" rel="noreferrer">See what changed</a>
      </div>
    </>}
  </dialog>;
}
