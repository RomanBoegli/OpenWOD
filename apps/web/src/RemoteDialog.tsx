import { useMemo, type RefObject } from 'react';
import type { RemoteWatchers } from './data/remote-control';
import { onlyHere, qrPath, remoteAddress } from './remote-qr';
import shared from './App.module.css';
import styles from './Remote.module.css';

/**
 * How a phone becomes a remote (ENG-16): the code to scan and the address behind it. The code is black on white
 * whatever the theme, because that is what a camera reads.
 */
export function RemoteDialog({ dialog, watchers }: { dialog: RefObject<HTMLDialogElement | null>; watchers: RemoteWatchers }) {
  const address = remoteAddress();
  const code = useMemo(() => qrPath(address), [address]);
  return <dialog ref={dialog} className={shared.dialog} aria-labelledby="remote-title">
    <h2 id="remote-title">Use a phone as a remote</h2>
    <p>Scan the code with the phone’s camera, or open the address there. Done, Switch, Pause and Resume then work from the phone, and the session stays on this device.</p>
    <svg className={styles.code} viewBox={`0 0 ${code.size} ${code.size}`} shapeRendering="crispEdges" role="img" aria-label="QR code of the remote’s address"><rect width={code.size} height={code.size} fill="#fff" /><path d={code.d} fill="#000" /></svg>
    <p className={styles.address} data-testid="remote-address">{address}</p>
    {onlyHere() && <p className={shared.notice} role="status">This address only works on this device. Open OpenWOD here by its address on the network, then show the code again.</p>}
    {watchers.count > 0 && <p className={styles.connected} role="status">Connected: {watchers.labels.join(', ') || `${watchers.count} ${watchers.count === 1 ? 'remote' : 'remotes'}`}</p>}
    <div className={shared.dialogActions}><button className={shared.primaryButton} onClick={() => dialog.current?.close()}>Close</button></div>
  </dialog>;
}
