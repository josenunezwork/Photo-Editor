// The `desk` section: the Python desk. No process stands behind it yet, so it handles nothing and the router answers every call `unavailable`.

import type { DesktopSection } from '../ipcRouter';

export const createSection = (): DesktopSection => ({ handlers: {} });
