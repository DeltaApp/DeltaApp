type IAppearance = Partial<{
  sideMenuPinned: boolean;
  /** check message images with the on-device classifier (opt-in) */
  scanImages: boolean;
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
