import { expect, it } from 'vitest';
import { checkSource } from './source';

it('checks current released file and metadata pins', async () => { await expect(checkSource()).resolves.toBeUndefined(); });
