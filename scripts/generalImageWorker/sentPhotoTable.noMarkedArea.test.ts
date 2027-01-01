import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CAPS, LIMIT_MS, row, SERVICES, SIZES, type ServiceName } from './sentPhotoTable.testFixture';

describe('no marked area', () => {
  const MAIN: Readonly<Record<ServiceName, string>> = {
    openai: 'e4b6eea06bd7e860', 'gemini tagged mask': '2e7530c02d2327e6', 'gemini envelope': '307aa31cf37f6c50', 'gemini lite first': 'fffcf58dc58cc93d',
  };
  it.each(Object.keys(SERVICES) as ServiceName[])('%s: never asked, and the same pictures leave as before', async name => {
    const digest = createHash('sha256');
    for (const cap of CAPS) for (const size of SIZES) for (const mark of [0.12, 0.56, 0.75]) for (const cropOnly of [true, false]) {
      const { asked, pictures } = await row(name, cap, size, mark, 0, false, cropOnly);
      expect(asked).toBe(false);
      for (const { width, height, data } of pictures) digest.update(`${width}x${height}`).update(data);
    }
    expect(digest.digest('hex').slice(0, 16)).toBe(MAIN[name]);
  }, LIMIT_MS);
});
