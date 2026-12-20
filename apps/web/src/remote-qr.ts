import { encode } from 'uqr';
import { REMOTE_HREF } from './router';

/** Where a phone finds the remote (ENG-16): this page's own address with the remote's route. It names no session, so it is the same for every one. */
export function remoteAddress(location: Pick<Location, 'origin' | 'pathname'> = window.location): string {
  return `${location.origin}${location.pathname}${REMOTE_HREF}`;
}

/** An address another device cannot reach: this device's own name for itself. */
export const onlyHere = (hostname: string = window.location.hostname): boolean => ['localhost', '127.0.0.1', '[::1]', '::1'].includes(hostname) || hostname.endsWith('.localhost');

/** The dark modules of a QR code as one SVG path, a unit square each, inside the quiet zone of four modules a scanner needs. */
export function qrPath(text: string): { size: number; d: string } {
  const { size, data } = encode(text, { ecc: 'M', border: 4 });
  let d = '';
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (data[y][x]) d += `M${x},${y}h1v1h-1z`;
  return { size, d };
}
