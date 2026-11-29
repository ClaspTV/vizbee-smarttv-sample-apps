// Single source of truth for flag keys + defaults. Adding a flag = one entry
// here; Settings UI, persistence and URL overrides adapt automatically.

export interface FeatureFlags {
  // HomeSSO toast styling: 'default' (SDK look) or 'dazn' (DAZN mockups).
  // Applied at show time; rendered in the "HomeSSO modal preview" section.
  homeSSOStyle: 'default' | 'dazn';
  // HomeSSO modal localization: 'default' = LTR, 'rtl' mirrors the layout for
  // right-to-left locales. Rendered in the "HomeSSO modal preview" section.
  homeSSOLocale: 'default' | 'rtl';
}

export const DEFAULT_FLAGS: FeatureFlags = {
  homeSSOStyle: 'dazn',
  homeSSOLocale: 'default',
};

export type FlagKey = keyof FeatureFlags;
// Value universe the flag framework supports (boolean = toggle, string = radio).
// Decoupled from current flags so toggle code paths stay valid with no boolean flag.
export type FlagValue = string | boolean;

export const FLAG_LABELS: Record<FlagKey, string> = {
  homeSSOStyle: 'HomeSSO Modal Style',
  homeSSOLocale: 'Localization',
};

// Labels for the options of each enum-typed flag. Boolean flags don't appear
// here — they render as a Toggle. Keys present here render as a RadioGroup.
export const FLAG_OPTIONS: Partial<Record<FlagKey, ReadonlyArray<{ value: string; label: string }>>> = {
  homeSSOStyle: [
    { value: 'default', label: 'Default style' },
    { value: 'dazn', label: 'DAZN style' },
  ],
  homeSSOLocale: [
    { value: 'default', label: 'Use Default' },
    { value: 'rtl', label: 'Use RTL (Arabic)' },
  ],
};
