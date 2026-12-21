import { useState } from 'react';
import { signIn } from './data/auth';
import { NetworkError } from './data/client';
import shared from './App.module.css';
import styles from './SignIn.module.css';

/**
 * The sign-in screen (UI-35): shown when the household server asks for a sign-in and this device has none. The fields
 * are plain and named as a password manager expects them, so iCloud Keychain and the others fill and save them. Nothing
 * is switched off while they are empty: a field a browser filled by itself may not have told the page yet.
 */
export function SignIn({ waiting = 0 }: { /** Changes on this device that wait to go up after the sign-in. */ waiting?: number }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await signIn(username, password); } catch (failure) {
      setError(failure instanceof NetworkError ? 'The household server cannot be reached. Try again when it is back.' : failure instanceof Error ? failure.message : String(failure));
    } finally { setBusy(false); }
  };
  return <section className={styles.signIn} aria-labelledby="sign-in-title">
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <h1 id="sign-in-title">Sign in</h1>
      <p>This household’s library asks who you are, once per device.{waiting > 0 && ` ${waiting} ${waiting === 1 ? 'change waits' : 'changes wait'} on this device and ${waiting === 1 ? 'goes' : 'go'} up after you sign in.`}</p>
      <label>Username<input name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required maxLength={200} value={username} onChange={event => setUsername(event.target.value)} /></label>
      <label>Password<input name="password" type="password" autoComplete="current-password" required maxLength={200} value={password} onChange={event => setPassword(event.target.value)} /></label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className={shared.primaryButton} aria-busy={busy || undefined}>Sign in</button>
    </form>
  </section>;
}
