export const PREFERENCES_COPY = Object.freeze({
  title: 'Preferences',
  modeHeading: 'Workspace',
  appearanceHeading: 'Appearance',
  theme: 'Theme',
  themes: Object.freeze({ dark: 'Dark', light: 'Light', system: 'System' } as const),
  themeFollowing: (resolved: 'dark' | 'light') =>
    resolved === 'dark' ? 'Following your system (Dark).' : 'Following your system (Light).',
  accent: 'Accent',
  accentNamed: (name: string) => `Accent ${name}`,
  customAccent: 'Custom accent color',
  accentAdjusted: (hex: string) => `Adjusted to ${hex} for contrast.`,
  workspaceHeading: 'Editor',
  pixelGrid: 'Show pixel grid',
  pixelGridDescription: 'Visible at 800% zoom and higher.',
  resetWorkspace: 'Reset Workspace',
  /** Why Reset Workspace is off, shown beside it rather than left to a hover. */
  resetWorkspaceReason: 'Already the default layout.',
});

export const PAID_IMAGE_GENERATION_PREFERENCE_COPY = Object.freeze({
  label: 'Allow paid image generation in Ask',
  description: 'Ask shows which service may receive a photo or crop before you send a request.',
});

export const ACCOUNTS_PREFERENCE_COPY = Object.freeze({
  heading: 'Accounts',
  open: 'Accounts…',
});
