import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function files(root: string): readonly string[] {
  const found: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) found.push(...files(path));
    else if (/\.(?:ts|tsx)$/u.test(entry.name)) found.push(path);
  }
  return found;
}

describe('Creative Studio publication authority source boundary', () => {
  it('keeps the completion issuer in Canvas and out of the portable Studio entry point', async () => {
    const [issuer, entry] = await Promise.all([import('../../../ui/canvas/studioPublicationIssuer?raw'), import('./index?raw')]);
    expect(issuer.default).toContain("publicationAuthority");
    expect(entry.default).not.toContain('publicationAuthority');
    expect(entry.default).not.toContain('completeReservedStudioPublicationV1');
  });
  it('admits authority imports only from the Canvas completion/materializer host', () => {
    const sourceRoot = join(process.cwd(), 'src');
    const importers = files(sourceRoot).filter((path) => readFileSync(path, 'utf8').includes('publicationAuthority'));
    expect(importers.map((path) => path.slice(sourceRoot.length))).toEqual([
      '/lib/automation/studio/publicationAuthority.boundary.test.ts',
      '/lib/automation/studio/publicationAuthority.test.ts',
      '/ui/canvas/studioPublicationIssuer.ts',
    ]);
  });
});
