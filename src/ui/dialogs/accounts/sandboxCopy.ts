// The engine sandbox's state in a person's words (ADR 0270's list). Its own module so the engine panel can say it
// without loading the desktop Accounts dialog.

import type { DesktopEngineSetup } from '@/lib/platform/host/desktopBridgeContract';

export const SANDBOX_COPY = Object.freeze({
  ready: 'Sandbox ready',
  stopped: 'Sandbox stopped',
  'image-missing': 'Sandbox image missing: the engine runs without it',
  'not-installed': 'Not installed: Ask can still plan and adjust; cut-outs and tools it writes need Colima (brew install colima docker)',
} satisfies Record<DesktopEngineSetup['sandbox'], string>);
