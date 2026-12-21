import styles from './Sparkline.module.css';

export interface SparkPoint { /** What a reader is told about the point: "03:42 on 5 Dec 2026". */ label: string; value: number }

/**
 * A small trend line (UI-38): the results of one block, or the one-rep maxes of one movement, oldest on the left.
 * One series and no axes: the number it belongs to stands beside it, and the list of values is on the same screen. The
 * line is drawn in a quiet ink and the newest point in the accent, so the eye lands on where things stand now. Colours
 * are the theme's own tokens. Each point answers the pointer with its value, and the whole is named for a screen reader.
 * Fewer than two points are no trend, and nothing is drawn.
 */
export function Sparkline({ points, label, width = 132, height = 36 }: { points: readonly SparkPoint[]; label: string; width?: number; height?: number }) {
  if (points.length < 2) return null;
  const pad = 6;
  const values = points.map(point => point.value);
  const low = Math.min(...values), high = Math.max(...values);
  const x = (index: number) => pad + index * (width - 2 * pad) / (points.length - 1);
  // A flat series runs through the middle. Otherwise the highest value touches the top, as on any chart.
  const y = (value: number) => high === low ? height / 2 : pad + (high - value) * (height - 2 * pad) / (high - low);
  const path = points.map((point, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)} ${y(point.value).toFixed(1)}`).join(' ');
  const last = points.length - 1;
  return <svg className={styles.spark} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${label}: ${points.length} results, from ${points[0].label} to ${points[last].label}`}>
    <path className={styles.line} d={path} />
    <circle className={styles.now} cx={x(last)} cy={y(points[last].value)} r={4} />
    {/* Each point's own target, wider than the mark: a pointer over it reads the value. */}
    {points.map((point, index) => <circle key={index} className={styles.hit} cx={x(index)} cy={y(point.value)} r={Math.max(6, (width - 2 * pad) / (points.length - 1) / 2)}><title>{point.label}</title></circle>)}
  </svg>;
}
