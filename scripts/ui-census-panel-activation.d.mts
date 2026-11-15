import type { Locator } from 'playwright';

export function activateCensusPanel(tab: Pick<Locator, 'click'>): Promise<void>;
