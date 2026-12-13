// The engine sandbox's state in a person's words (ADR 0270's list). Its own module so the engine panel can say it
// without loading the desktop Accounts dialog.

import type { DesktopEngineSetup } from '@/lib/platform/host/desktopBridgeContract';

export const SANDBOX_COPY = Object.freeze({
  ready: 'Cut-out helper ready',
  stopped: 'Cut-out helper stopped',
  'image-missing': 'Cut-out helper is incomplete: the engine runs without it',
  'not-installed': 'Cut-outs need an extra helper app, which isn’t installed. Ask can still plan and adjust.',
} satisfies Record<DesktopEngineSetup['sandbox'], string>);
