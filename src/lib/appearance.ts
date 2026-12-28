/**
 * Custom colours. The editable set is small on purpose (four colours per theme); everything else
 * (hover, inverse, link, accent ink and tint) is derived so a custom palette stays coherent.
 *
 * Variables go on <body>, not <html>: the light theme sets its own values on the body, and an
 * inherited value from <html> always loses to those.
 */
export type ColorKey = 'background' | 'surface' | 'text' | 'accent';
export type Colors = Partial<Record<ColorKey, string>>;
export type ThemeName = 'dark' | 'light';

/** What this device remembers about the look of the app, whoever is signed in. */
export type IAppearance = Partial<{
  sideMenuPinned: boolean;
  /** the member list beside the chat was closed */
  membersHidden: boolean;
  /** check message images with the on-device classifier (opt-in) */
  scanImages: boolean;
  /** a button above the chat opens the developer tools (opt-in) */
  devTools: boolean;
  /** custom colours per theme, edited in Settings */
  colors: Partial<Record<ThemeName, Colors>>;
  /** legacy raw overrides, applied to both themes */
  css: Partial<{
    '--background-color': string;
    '--other-background': string;
    '--background-hover': string;
    '--higher-color': string;
    '--text-color': string;
    '--link-color': string;
    '--link-hover': string;
  }>;
}>;

export const COLOR_LABELS: Record<ColorKey, string> = {
  background: 'Background',
  surface: 'Panels',
  text: 'Text',
  accent: 'Accent',
};

const PINK: Record<ThemeName, Required<Colors>> = {
  dark: { background: '#4a0529', surface: '#840a4a', text: '#fff0f7', accent: '#f472b6' },
  light: { background: '#fdf0f7', surface: '#f9a8d4', text: '#33061d', accent: '#840a4a' },
};

/** The shipped colours, for the editor's starting point and reset. Mirrors app.scss. */
export const DEFAULTS: Record<ThemeName, Required<Colors>> =
  // the class of static/theme-init.js; there is no document while the pages are prerendered
  typeof document !== 'undefined' && document.documentElement.classList.contains('pink')
    ? PINK
    : {
        dark: { background: '#14151a', surface: '#1c1e24', text: '#ecebe6', accent: '#ff6b1a' },
        light: { background: '#eceef1', surface: '#ffffff', text: '#1a1c21', accent: '#c23d00' },
      };

export const isHex = (v: unknown): v is string =>
  typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The CSS variables for a palette; invalid entries are ignored. */
export function varsFor(colors: Colors | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!colors) return out;
  const { background, surface, text, accent } = colors;
  if (isHex(background)) {
    out['--background-color'] = background;
    out['--background-hover'] = `color-mix(in oklab, ${background} 90%, var(--text-color))`;
  }
  if (isHex(surface)) out['--higher-color'] = surface;
  if (isHex(text)) {
    out['--text-color'] = text;
    out['--other-background'] = text;
  }
  if (isHex(accent)) {
    out['--accent'] = accent;
    out['--accent-text'] = accent;
    out['--link-color'] = accent;
    out['--link-hover'] = `color-mix(in oklab, ${accent} 70%, var(--text-color))`;
    out['--accent-ink'] =
      contrast(accent, '#ffffff') >= contrast(accent, '#160b04') ? '#ffffff' : '#160b04';
  }
  return out;
}

/** Warnings worth showing next to the editor. */
export function warnings(colors: Colors | undefined, theme: ThemeName): string[] {
  const c = {
    ...DEFAULTS[theme],
    ...Object.fromEntries(Object.entries(colors ?? {}).filter(([, v]) => isHex(v))),
  };
  const out: string[] = [];
  if (contrast(c.text, c.background) < 4.5) out.push('Text is hard to read on this background.');
  if (contrast(c.accent, c.background) < 3)
    out.push('The accent is hard to see on this background.');
  return out;
}

let applied: string[] = [];

/** Put a theme's palette (and any legacy `css` overrides) on <body>, removing what it set before. */
export function applyAppearance(
  settings:
    { colors?: Partial<Record<ThemeName, Colors>>; css?: Record<string, string> } | undefined,
  theme: ThemeName,
  el: HTMLElement = document.body,
) {
  for (const key of applied) el.style.removeProperty(key);
  // earlier builds wrote the legacy overrides on <html>
  for (const key of Object.keys(settings?.css ?? {}))
    document.documentElement.style.removeProperty(key);
  const vars = { ...(settings?.css ?? {}), ...varsFor(settings?.colors?.[theme]) };
  // pink has fixed colours here; `initial` makes them follow one's own background and panels, like in the other palette
  if (vars['--background-color']) vars['--servers-ground'] = 'initial';
  if (vars['--higher-color']) vars['--code-ground'] = 'initial';
  applied = Object.keys(vars);
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
}
