import type { Page } from 'playwright';

export function openSampleAndWaitForEditor(
  page: Page,
  settle: (page: Page) => Promise<void>,
): Promise<number>;
