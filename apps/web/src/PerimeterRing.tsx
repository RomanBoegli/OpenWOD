import { useRef, type RefObject } from 'react';
import { perimeterPath, useBoxSize } from './perimeter';
import styles from './App.module.css';

/**
 * The timer ring around a frame (section 8.3): a track and, over it, the share of the time that is left, drawn along
 * the frame's own outline. Whoever shows it writes the share to `progress` per frame. The training view has it, and
 * the remote, which draws what the training view draws (ENG-16).
 */
export function Perimeter({ progress, width }: { progress: RefObject<SVGPathElement | null>; width: number }) {
  const svg = useRef<SVGSVGElement>(null);
  // Measured before the first paint, so the ring is never drawn for a frame of a made-up size.
  const { width: w, height: h } = useBoxSize(svg, { width: 1000, height: 700 });
  const d = perimeterPath(w, h, width);
  return <svg className={styles.perimeter} ref={svg} aria-hidden="true" data-perimeter=""><path className={styles.borderTrack} d={d} /><path ref={progress} className={styles.borderProgress} pathLength="1" strokeDasharray="1 1" d={d} /></svg>;
}
