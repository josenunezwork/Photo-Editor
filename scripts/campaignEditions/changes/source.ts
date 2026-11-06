import { admitRelease, demand, type EditionRelease } from './contract';
import { isRecord } from '@/lib/guards';

/** The import is fixed; there is no CLI verifier override or JSON-only admission path. */
export async function verifySource(dir: string): Promise<EditionRelease> {
  const modulePath = '../core/verified.ts';
  const core: unknown = await import(modulePath);
  demand(isRecord(core) && typeof core.verifyRelease === 'function', 'core-release-verifier-unavailable');
  return admitRelease(await core.verifyRelease(dir));
}
