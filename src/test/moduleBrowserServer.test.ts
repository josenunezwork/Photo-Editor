import { expect, it } from 'vitest';

import { startModuleBrowserServer } from './moduleBrowserServer';

it('hears nothing of files rewritten while it runs, so a page never holds two copies of one module', async () => {
  const { server } = await startModuleBrowserServer();
  try {
    expect(server.config.server.watch).toBeNull();
  } finally {
    await server.close();
  }
});
