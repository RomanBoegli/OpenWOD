import { useEffect, useSyncExternalStore } from 'react';
import type { Preferences, ThemePreference } from './preferences';

export type Theme = 'light' | 'dark';
const THEME_COLOR: Record<Theme, string> = { dark: '#101613', light: '#f3f5ee' };

function resolveTheme(preference: ThemePreference, prefersDark: boolean): Theme {
  return preference === 'auto' ? (prefersDark ? 'dark' : 'light') : preference;
}

const PREFERS_DARK = '(prefers-color-scheme: dark)';
const onSystemTheme = (notify: () => void) => { const media = window.matchMedia(PREFERS_DARK); media.addEventListener('change', notify); return () => media.removeEventListener('change', notify); };

/** The theme in effect: the explicit choice, or the operating system's while the preference is Auto, followed live. */
export function useResolvedTheme(preference: ThemePreference): Theme {
  return resolveTheme(preference, useSyncExternalStore(onSystemTheme, () => window.matchMedia(PREFERS_DARK).matches));
}

/**
 * The stylesheet's own colours per theme, mirrored from global.css: a setting shows the built-in colour of either theme,
 * and only the one in effect can be read from the page.
 */
export const BUILT_IN_COLORS = {
  accent: { dark: '#c8ee91', light: '#3f8313' },
  rest: { dark: '#a3cbf0', light: '#1d5fa8' },
  paused: { dark: '#d1ccb8', light: '#6a6355' },
  amber: { dark: '#f4ca80', light: '#a35f00' },
  red: { dark: '#ff998c', light: '#c12b1e' },
} satisfies Record<string, Record<Theme, string>>;

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme]);
}

const ACCENT_TOKENS = ['--accent', '--accent-text', '--accent-fill', '--accent-fill-hover', '--accent-ink', '--accent-border', '--accent-soft', '--accent-track', '--focus', '--phase-work', '--brand-symbol', '--selection', '--selection-ink'] as const;

function hexToHsl(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (d === 0) return [0, 0, l * 100];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s * 100, l * 100];
}

function hslToHex(h: number, s: number, l: number): string {
  const sat = s / 100, light = l / 100;
  const f = (n: number) => { const k = (n + h / 30) % 12; const a = sat * Math.min(light, 1 - light); return Math.round(255 * (light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); };
  return `#${f(0)}${f(8)}${f(4)}`;
}

const channel = (value: number) => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
/** Relative luminance (WCAG) of a #rrggbb colour. */
function luminance(hex: string): number { const [r, g, b] = [1, 3, 5].map(at => channel(parseInt(hex.slice(at, at + 2), 16))); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }
/** The WCAG contrast ratio of two #rrggbb colours, 1 to 21. */
export function contrastRatio(a: string, b: string): number { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }

/** Text reads at 4.5:1 (WCAG AA); a ring, a bar or a dot at 3:1. */
const TEXT = 4.5, GRAPHIC = 3;
const GROUND_TOKENS = ['--bg', '--surface-1', '--surface-2'] as const;
const groundCache = new Map<Theme, string[]>();
/**
 * What a tinted colour is read on: the page and the cards at every background depth, tinted with any hue (the accent
 * tints them). In the light theme the darkest of them decides, in the dark theme the lightest.
 */
function grounds(theme: Theme): string[] {
  let found = groundCache.get(theme);
  if (!found) {
    const ladders = Object.values(theme === 'dark' ? NEUTRALS.dark : NEUTRALS.light);
    found = [...new Set(ladders.flatMap(ladder => GROUND_TOKENS.flatMap(token => Array.from({ length: 12 }, (_, step) => hslToHex(step * 30, ladder[token][0], ladder[token][1])))))];
    groundCache.set(theme, found);
  }
  return found;
}

/**
 * The lightness nearest `wanted` at which a hue reads at `ratio` on every one of `against`: the same lightness reads very
 * differently by hue (a yellow at 31 % is far brighter than a blue), so a colour that falls short is taken darker in the
 * light theme and lighter in the dark one, and one that reads already stays as it is.
 */
function readable(h: number, s: number, wanted: number, against: string[], ratio: number, theme: Theme): number {
  let l = wanted;
  while (l > 0 && l < 100 && !against.every(ground => contrastRatio(hslToHex(h, s, l), ground) >= ratio)) l += theme === 'light' ? -0.5 : 0.5;
  return Math.max(0, Math.min(100, l));
}

/**
 * The hue and saturation a chosen colour tints with. A colour with almost no hue of its own (a grey, black, white, or a
 * near-white tinge) would take whatever hue its rounding gives, red for a pure grey: it keeps the built-in hue instead,
 * saturated enough to read as an accent.
 */
function tint(hex: string, builtIn: string): [number, number] {
  const channels = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));
  const [h, s] = hexToHsl((Math.max(...channels) - Math.min(...channels)) / 255 < 0.06 ? builtIn : hex);
  return [h, Math.min(85, Math.max(45, s))];
}

/**
 * Tints the whole accent family from one chosen colour: the dark theme wants a light, luminous accent, the light theme a
 * deep one that stays readable as text on the page. Hue and saturation come from the choice; the lightness starts where
 * the built-in green has it and moves only as far as the hue needs to read: text and the fill under white text at 4.5:1,
 * the accent itself (rings, bars, the work phase) at 3:1, on every background depth.
 */
export function accentTokens(hex: string, theme: Theme): Record<(typeof ACCENT_TOKENS)[number], string> {
  const [h, s] = tint(hex, BUILT_IN_COLORS.accent[theme]);
  if (theme === 'dark') {
    const l = readable(h, s, 75, grounds(theme), TEXT, theme);
    const accent = hslToHex(h, s, l), lighter = hslToHex(h, s, Math.min(95, l + 6));
    return { '--accent': accent, '--accent-text': accent, '--accent-fill': accent, '--accent-fill-hover': lighter, '--accent-ink': hslToHex(h, 25, 9), '--accent-border': lighter, '--accent-soft': `${accent}10`, '--accent-track': `${accent}1e`, '--focus': lighter, '--phase-work': accent, '--brand-symbol': accent, '--selection': accent, '--selection-ink': hslToHex(h, 25, 9) };
  }
  const fillL = readable(h, s, 31, ['#ffffff'], TEXT, theme), accentL = readable(h, s, 34, grounds(theme), GRAPHIC, theme);
  const fill = hslToHex(h, s, fillL), text = hslToHex(h, s, readable(h, s, 27, grounds(theme), TEXT, theme)), accent = hslToHex(h, s, accentL);
  return { '--accent': accent, '--accent-text': text, '--accent-fill': fill, '--accent-fill-hover': hslToHex(h, s, fillL + 6), '--accent-ink': '#ffffff', '--accent-border': fill, '--accent-soft': `${fill}14`, '--accent-track': `${fill}22`, '--focus': fill, '--phase-work': accent, '--brand-symbol': hslToHex(h, s, accentL + 6), '--selection': hslToHex(h, s, 78), '--selection-ink': hslToHex(h, 25, 9) };
}

const REST_TOKENS = ['--phase-rest'] as const;

/**
 * The rest colour of the player (rest and transition phases, the waiting lane) is tinted the same way. It names the
 * phase in words, so it reads as text (4.5:1) on every depth; the built-in blue does at its own lightness, and a hue
 * that does not is taken darker or lighter until it does.
 */
export function restTokens(hex: string, theme: Theme): Record<(typeof REST_TOKENS)[number], string> {
  const [h, s] = tint(hex, BUILT_IN_COLORS.rest[theme]);
  return { '--phase-rest': hslToHex(h, s, readable(h, s, theme === 'dark' ? 79 : 39, grounds(theme), TEXT, theme)) };
}

export type DarkBackground = 'black' | 'deep' | 'grey';
export type LightBackground = 'white' | 'paper' | 'grey';
export interface BackgroundChoice { dark: DarkBackground; light: LightBackground }
export const DARK_BACKGROUNDS: DarkBackground[] = ['black', 'deep', 'grey'];
export const LIGHT_BACKGROUNDS: LightBackground[] = ['white', 'paper', 'grey'];
export const DEFAULT_BACKGROUND: BackgroundChoice = { dark: 'deep', light: 'paper' };

const NEUTRAL_TOKENS = ['--bg', '--bg-glow', '--ink', '--ink-2', '--ink-3', '--ink-4', '--neutral-track', '--surface-1', '--surface-2', '--surface-3', '--surface-4', '--surface-5', '--input-bg', '--backdrop', '--brand-surface'] as const;
type NeutralToken = (typeof NEUTRAL_TOKENS)[number];
/** Saturation, lightness and an optional alpha suffix per token. */
type Spec = [number, number, string?];
type Ladder = Record<NeutralToken, Spec>;

/**
 * The page's neutrals (background and its glow, cards, inputs, the text greys, the dialog backdrop) as saturation and
 * lightness per background depth. Deep and Paper are the built-in values measured from the stylesheet, so the default
 * depth with a chosen accent only swaps the hue. Black and White push the extremes, Grey lifts the dark theme and dims
 * the light one, with the text greys moved to keep their contrast on it.
 */
const NEUTRALS: { dark: Record<DarkBackground, Ladder>; light: Record<LightBackground, Ladder> } = {
  dark: {
    black: { '--bg': [10, 2.5], '--bg-glow': [12, 6, '55'], '--ink': [22, 92.9], '--ink-2': [17, 76.5], '--ink-3': [12, 66.3], '--ink-4': [9, 49.8], '--neutral-track': [12, 66.3], '--surface-1': [8, 6], '--surface-2': [8, 8], '--surface-3': [8, 7], '--surface-4': [8, 9.5], '--surface-5': [8, 16], '--input-bg': [8, 4.5], '--backdrop': [20, 1, 'cc'], '--brand-surface': [10, 3] },
    deep: { '--bg': [16, 7.5], '--bg-glow': [16, 12.5, '55'], '--ink': [22, 92.9], '--ink-2': [17, 76.5], '--ink-3': [12, 66.3], '--ink-4': [9, 49.8], '--neutral-track': [12, 66.3], '--surface-1': [14, 11.4], '--surface-2': [15, 13.9], '--surface-3': [12, 12.5], '--surface-4': [16, 14.9], '--surface-5': [15, 21.8], '--input-bg': [20, 9.8], '--backdrop': [33, 3.5, 'bd'], '--brand-surface': [18, 7.6] },
    grey: { '--bg': [6, 15], '--bg-glow': [6, 21, '55'], '--ink': [8, 94], '--ink-2': [6, 79], '--ink-3': [5, 70], '--ink-4': [4, 57], '--neutral-track': [5, 70], '--surface-1': [6, 19], '--surface-2': [6, 22], '--surface-3': [6, 20.5], '--surface-4': [6, 24], '--surface-5': [6, 32], '--input-bg': [6, 17], '--backdrop': [10, 6, 'bd'], '--brand-surface': [6, 15] },
  },
  light: {
    white: { '--bg': [10, 99], '--bg-glow': [30, 92, '55'], '--ink': [15, 9.2], '--ink-2': [9, 24.9], '--ink-3': [6, 37.6], '--ink-4': [5, 49.6], '--neutral-track': [5, 49.6], '--surface-1': [0, 100], '--surface-2': [15, 98.5], '--surface-3': [10, 93.5], '--surface-4': [0, 100], '--surface-5': [0, 100], '--input-bg': [0, 100], '--backdrop': [13, 11.8, 'b0'], '--brand-surface': [10, 99] },
    paper: { '--bg': [26, 94.7], '--bg-glow': [43, 80.8, '55'], '--ink': [15, 9.2], '--ink-2': [9, 24.9], '--ink-3': [6, 37.6], '--ink-4': [5, 49.6], '--neutral-track': [5, 49.6], '--surface-1': [0, 100], '--surface-2': [41, 96.7], '--surface-3': [22, 90.4], '--surface-4': [0, 100], '--surface-5': [0, 100], '--input-bg': [0, 100], '--backdrop': [13, 11.8, 'b0'], '--brand-surface': [30, 95.5] },
    grey: { '--bg': [8, 88], '--bg-glow': [12, 80, '55'], '--ink': [12, 8], '--ink-2': [8, 22], '--ink-3': [6, 32], '--ink-4': [5, 42], '--neutral-track': [5, 42], '--surface-1': [6, 96], '--surface-2': [8, 93], '--surface-3': [8, 84], '--surface-4': [6, 96], '--surface-5': [6, 97], '--input-bg': [6, 97.5], '--backdrop': [10, 11.8, 'b0'], '--brand-surface': [8, 90] },
  },
};
/** The hue of the built-in green neutrals, used when a depth is chosen without an accent. */
const BUILT_IN_NEUTRAL_HUE: Record<Theme, number> = { dark: 115, light: 90 };

/** The neutrals for a theme: the hue of the chosen accent (or the built-in green's), the depth's saturation and lightness. */
export function neutralTokens(accentHex: string, depth: DarkBackground | LightBackground, theme: Theme): Record<NeutralToken, string> {
  // A colour with no hue of its own keeps the built-in neutrals' hue, as its accent keeps the built-in accent's (see tint).
  const channels = isHex(accentHex) ? [1, 3, 5].map(at => parseInt(accentHex.slice(at, at + 2), 16)) : [];
  const hue = channels.length && (Math.max(...channels) - Math.min(...channels)) / 255 >= 0.06 ? hexToHsl(accentHex)[0] : BUILT_IN_NEUTRAL_HUE[theme];
  const ladder = theme === 'dark' ? NEUTRALS.dark[depth as DarkBackground] ?? NEUTRALS.dark.deep : NEUTRALS.light[depth as LightBackground] ?? NEUTRALS.light.paper;
  return Object.fromEntries(NEUTRAL_TOKENS.map(token => { const [s, l, alpha = ''] = ladder[token]; return [token, `${hslToHex(hue, s, l)}${alpha}`]; })) as Record<NeutralToken, string>;
}

const isHex = (value: string) => /^#[0-9a-f]{6}$/i.test(value);

/**
 * The custom properties a theme sets over its stylesheet: a chosen accent, a chosen rest colour, and the neutrals when the
 * accent or the depth differs from the built-in ones. Empty when everything is built in.
 */
export function paletteFor(theme: Theme, accentHex: string, restHex: string, depth: DarkBackground | LightBackground): Record<string, string> {
  const builtInNeutrals = !isHex(accentHex) && depth === DEFAULT_BACKGROUND[theme];
  return {
    ...(isHex(accentHex) ? accentTokens(accentHex, theme) : {}),
    ...(isHex(restHex) ? restTokens(restHex, theme) : {}),
    ...(builtInNeutrals ? {} : neutralTokens(accentHex, depth, theme)),
  };
}

/** Sets the theme's palette over the stylesheet, clearing every token it leaves to the stylesheet. */
function applyPalette(palette: Record<string, string>) {
  const style = document.documentElement.style;
  for (const token of [...ACCENT_TOKENS, ...REST_TOKENS, ...NEUTRAL_TOKENS]) { if (palette[token]) style.setProperty(token, palette[token]); else style.removeProperty(token); }
}

/**
 * The palettes index.html applies before first paint, so a chosen background never flashes the built-in one. Both themes
 * are kept: a change made to the theme not in effect shows from the first frame once that theme is. Mirrors the script there.
 */
const PALETTE_KEY = 'openwod.palette';
function rememberPalettes(palettes: Record<Theme, Record<string, string>>) {
  try { localStorage.setItem(PALETTE_KEY, JSON.stringify(palettes)); } catch { /* Storage unavailable: the page still paints, only the first frame shows the built-in palette. */ }
}

/** Auto follows the operating system and reacts to live changes; an explicit choice overrides it. Each theme applies its own accent, rest colour and background depth. */
export function useTheme(preference: ThemePreference, accent: Preferences['accent'], rest: Preferences['restColor'], background: BackgroundChoice) {
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const palettes = { dark: paletteFor('dark', accent.dark, rest.dark, background.dark), light: paletteFor('light', accent.light, rest.light, background.light) };
    rememberPalettes(palettes);
    const update = () => {
      const theme = resolveTheme(preference, media.matches);
      applyTheme(theme); applyPalette(palettes[theme]);
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', palettes[theme]['--bg'] || THEME_COLOR[theme]);
    };
    update();
    if (preference !== 'auto') return;
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [preference, accent.dark, accent.light, rest.dark, rest.light, background.dark, background.light]);
}
