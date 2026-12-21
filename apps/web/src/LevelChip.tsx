import { useState, type MouseEvent, type ReactNode } from 'react';
import { LEVEL_LETTERS, loadUnitLabel, nearestLevel, shownLoad, type ShownLoad } from '../../../packages/domain/src/prescription';
import { LOAD_LEVELS, type LoadLevel, type Prescription } from '../../../packages/domain/src/schema';
import type { LoadView } from './load-view';
import styles from './LevelChip.module.css';

export const LEVEL_LABELS: Record<LoadLevel, string> = { light: 'Light', medium: 'Medium', heavy: 'Heavy' };
export { LEVEL_LETTERS };

/** A ski-slope style chip: blue L, red M, black H. The letter is always present, so colour is never the only cue. */
function LevelChip({ level }: { level: LoadLevel }) {
  return <span className={styles.chip} data-level={level} title={LEVEL_LABELS[level]} aria-label={LEVEL_LABELS[level]}>{LEVEL_LETTERS[level]}</span>;
}

const said = (shown: ShownLoad) => `${shown.amount} ${loadUnitLabel(shown.unit)}${shown.percent === undefined ? '' : `, ${shown.percent} %`}`;
/** A tap on a level is that and nothing more: not a tap on the row or the card the load stands in. */
const only = (action: () => void) => (event: MouseEvent) => { event.stopPropagation(); action(); };

/**
 * A prescription's load as one athlete reads it (LIB-11). Without a view it is the load as written: every level side
 * by side with the unit once, "L 15 (12) · M 25 (19) · H 34 (25) kg", the women's amount in brackets.
 * - The level the lane's athlete chose for the movement shows alone, as one weight. A tap on it brings the other levels
 *   back, and a tap on one of those is remembered for that athlete and that movement.
 * - While nothing is chosen every level shows as written, and a tap on one chooses it.
 * - A percentage shows as the weight it comes to once the athlete has a one-rep max for the movement, with the
 *   percentage beside it.
 */
export function LoadLevels({ load, view = {} }: { load: Prescription['load']; view?: LoadView }) {
  const [open, setOpen] = useState(false);
  if (!load) return null;
  const unit = (shown: ShownLoad) => <span className={styles.unit}>{` ${loadUnitLabel(shown.unit)}`}</span>;
  const percent = (shown: ShownLoad) => shown.percent === undefined ? null : <span className={styles.percent}>{shown.percent} %</span>;
  if ('value' in load) { const shown = shownLoad(load, view); return <span className={styles.line}><span>{shown.amount}</span>{unit(shown)}{percent(shown)}</span>; }
  const levels = LOAD_LEVELS.filter(level => load[level]);
  if (!levels.length) return null;
  const chosen = view.level ? nearestLevel(load, view.level) : undefined;
  const choose = view.onLevel;
  if (chosen && !open) {
    const shown = shownLoad(load[chosen]!, view);
    const body = <><LevelChip level={chosen} /><span>{shown.amount}</span>{unit(shown)}{percent(shown)}</>;
    return choose && levels.length > 1
      ? <button type="button" className={`${styles.line} ${styles.pick}`} data-chosen aria-expanded="false" aria-label={`${LEVEL_LABELS[chosen]}, ${said(shown)}. Change level`} onClick={only(() => setOpen(true))}>{body}</button>
      : <span className={styles.line}>{body}</span>;
  }
  const shown = levels.map(level => shownLoad(load[level]!, view));
  // A file may give its levels in different units (60 % of 1RM light, 100 kg heavy), and a max turns a percentage into a weight: then each level names its own.
  const together = shown.every(item => item.unit === shown[0].unit && item.percent === undefined);
  const line = (level: LoadLevel, index: number): ReactNode => {
    const body = <><LevelChip level={level} /><span>{shown[index].amount}</span>{!together && <>{unit(shown[index])}{percent(shown[index])}</>}</>;
    return choose
      ? <button key={level} type="button" className={`${styles.line} ${styles.pick}`} aria-pressed={chosen === level} aria-label={`${LEVEL_LABELS[level]}, ${said(shown[index])}`} onClick={only(() => { choose(level); setOpen(false); })}>{body}</button>
      : <span key={level} className={styles.line}>{body}</span>;
  };
  return <span className={styles.levels} role={choose ? 'group' : undefined} aria-label={choose ? 'Load level' : undefined}>{levels.map(line)}{together && unit(shown[0])}</span>;
}
