type IAppearance = Partial<{
  sideMenuPinned: boolean;
  /** check message images with the on-device classifier (opt-in) */
  scanImages: boolean;
  /** custom colours per theme, edited in Settings (see lib/appearance.ts) */
  colors: Partial<
    Record<'dark' | 'light', Partial<Record<'background' | 'surface' | 'text' | 'accent', string>>>
  >;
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
