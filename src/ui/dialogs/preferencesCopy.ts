import { LIBRARY_STORAGE_COPY } from '@/lib/library/storageUsage';

export const PREFERENCES_COPY = Object.freeze({
  title: 'Preferences',
  generalHeading: 'General',
  workspace: 'Workspace',
  /** Ends both workspace descriptions elsewhere; here it is only each option's spoken description, so the row keeps one line. */
  modeParity: 'Your photos, history and shortcuts are the same in both.',
  /** The same name as View ▸ Appearance. */
  appearance: 'Appearance',
  themes: Object.freeze({ dark: 'Dark', light: 'Light', system: 'System' } as const),
  themeFollowing: (resolved: 'dark' | 'light') =>
    resolved === 'dark' ? 'Following your system (Dark).' : 'Following your system (Light).',
  themeFixed: Object.freeze({ dark: 'Always dark.', light: 'Always light, with a gray room round the photo.' } as const),
  askHeading: 'Ask',
  pixelGrid: 'Show pixel grid',
  pixelGridDescription: 'Visible at 800% zoom and higher.',
  headStart: 'Prepare photos while idle',
  headStartDescription: 'Finds the subject while you look at a photo, so the first cut-out comes faster. Uses more power.',
  safetyCopies: 'Safety copies',
  safetyCopiesDescription: 'Copies changed projects into a folder of yours.',
  safetyCopiesOpen: 'Open…',
  storageHeading: 'This device',
  storage: LIBRARY_STORAGE_COPY.used,
  storageDescription: LIBRARY_STORAGE_COPY.usedDescription,
  /** Same words as the storage line in a project's footer. */
  storageUsage: LIBRARY_STORAGE_COPY.usage,
  /** Names the row Reset Workspace sits in: it resets panels, rulers and view options, not the Essentials/Pro choice. */
  layout: 'Panels and view',
  resetWorkspace: 'Reset Workspace',
  resetWorkspaceHelp: 'Puts panels, rulers, guides and the pixel grid back to their defaults.',
  /** Why Reset Workspace is off, shown under the row's name rather than left to a hover. */
  resetWorkspaceReason: 'Already the default layout.',
});

export const PAID_IMAGE_GENERATION_PREFERENCE_COPY = Object.freeze({
  label: 'Allow paid images',
  description: 'Lets Ask use a paid image service, within your spending limit. Ask names the service that may receive a photo or crop before you send. When off, Ask never uses one. With the image engine on, change the limit from Spending limits… in Ask’s Image Engine panel.',
});

export const ACCOUNTS_PREFERENCE_COPY = Object.freeze({
  label: 'AI and accounts',
  /** What lives behind Power…, said beside the button on the same row. */
  description: 'What does the thinking, what makes pictures, and your accounts.',
  open: 'Power…',
});
