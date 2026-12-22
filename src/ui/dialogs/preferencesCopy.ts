export const PREFERENCES_COPY = Object.freeze({
  title: 'Preferences',
  modeHeading: 'Workspace',
  /** Ends both workspace descriptions elsewhere; here it is one fixed line, so switching changes only the line above. */
  modeParity: 'Your photos, history and shortcuts are the same in both.',
  appearanceHeading: 'Appearance',
  theme: 'Theme',
  themes: Object.freeze({ dark: 'Dark', light: 'Light', system: 'System' } as const),
  themeFollowing: (resolved: 'dark' | 'light') =>
    resolved === 'dark' ? 'Following your system (Dark).' : 'Following your system (Light).',
  accent: 'Accent',
  accentNamed: (name: string) => `Accent ${name}`,
  customAccent: 'Custom accent color',
  /** The pill's words beside the custom swatch; the hex it holds is the pill's tooltip. */
  customAccentChip: 'Custom…',
  accentAdjusted: (hex: string) => `Adjusted to ${hex} for contrast.`,
  askHeading: 'Ask',
  workspaceHeading: 'Editor',
  pixelGrid: 'Show pixel grid',
  pixelGridDescription: 'Visible at 800% zoom and higher.',
  /** Names the row Reset Workspace sits in: it resets panels, rulers and view options, not the Essentials/Pro choice. */
  layout: 'Panels and view',
  resetWorkspace: 'Reset Workspace',
  /** Why Reset Workspace is off, shown under the row's name rather than left to a hover. */
  resetWorkspaceReason: 'Already the default layout.',
});

export const PAID_IMAGE_GENERATION_PREFERENCE_COPY = Object.freeze({
  label: 'Allow paid images',
  description: 'Lets Ask use a paid image service, within your spending limit. Ask names the service that may receive a photo or crop before you send. When off, Ask never uses one. With the image engine on, change the limit from Spending limits… in Ask’s Image Engine panel.',
});

export const ACCOUNTS_PREFERENCE_COPY = Object.freeze({
  /** What lives behind Accounts…, said beside the button on the same row. */
  description: 'The AI that Ask plans with, AI tools and API keys.',
  open: 'Accounts…',
});
