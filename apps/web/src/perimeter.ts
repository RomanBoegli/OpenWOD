import { useLayoutEffect, useState, type RefObject } from 'react';

/**
 * The timer ring's path in a box of `w` × `h` pixels, from the top centre clockwise. The stroke is centred on the path,
 * so the inset grows with the width and the stroke stays inside the box, and the corners shrink as it does, so the
 * outer edge keeps to a panel rounded by `radius`. The player and the settings' miniature draw the same ring.
 */
export function perimeterPath(w: number, h: number, width: number, radius = 25): string {
  const i = width / 2 + 2;
  const c = Math.max(4, radius - i);
  return `M${w / 2} ${i}H${w - c - i}Q${w - i} ${i} ${w - i} ${c + i}V${h - c - i}Q${w - i} ${h - i} ${w - c - i} ${h - i}H${c + i}Q${i} ${h - i} ${i} ${h - c - i}V${c + i}Q${i} ${i} ${c + i} ${i}H${w / 2}`;
}

/** The size of an element in pixels, measured before the first paint and followed through every resize and turn. */
export function useBoxSize(element: RefObject<Element | null>, initial: { width: number; height: number }) {
  const [size, setSize] = useState(initial);
  useLayoutEffect(() => {
    const node = element.current;
    if (!node) return;
    const measure = (width: number, height: number) => setSize(last => last.width === width && last.height === height ? last : { width, height });
    const box = node.getBoundingClientRect();
    measure(box.width, box.height);
    const observer = new ResizeObserver(([entry]) => measure(entry.contentRect.width, entry.contentRect.height));
    observer.observe(node);
    return () => observer.disconnect();
  }, [element]);
  return size;
}
