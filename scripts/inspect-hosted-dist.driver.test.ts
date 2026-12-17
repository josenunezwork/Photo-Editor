import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildCspHeaderValue, buildCspMetaValue } from '@/lib/security/cspPolicy';
import { inspectHostedDist } from './inspect-hosted-dist';

const temporaryDirectories: string[] = [];

/** A minimal hosted dist that passes every hosted check. */
function hostedFixture(): string {
  const dist = mkdtempSync(resolve(tmpdir(), 'gimpshop-hosted-dist-'));
  temporaryDirectories.push(dist);
  const noStore = '  Cache-Control: no-store, max-age=0, must-revalidate';
  writeFileSync(resolve(dist, '_headers'), [
    '/*', `  Content-Security-Policy: ${buildCspHeaderValue('hosted')}`,
    '/', noStore,
    '/index.html', noStore,
    '/sw.js', noStore,
    '',
  ].join('\n'));
  writeFileSync(resolve(dist, 'index.html'), [
    '<!doctype html>',
    '<meta name="gimpshop-hosted-build" content="true">',
    `<meta http-equiv="Content-Security-Policy" content="${buildCspMetaValue('hosted')}" />`,
  ].join('\n'));
  writeFileSync(resolve(dist, 'sw.js'), '/* GIMPSHOP_HOSTED_KILL_SWITCH */ self.registration.unregister();');
  mkdirSync(resolve(dist, 'assets'));
  writeFileSync(resolve(dist, 'assets/index-x.js'), 'console.info("app");');
  return dist;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe('inspectHostedDist and the sign-in frame', () => {
  it('fails a hosted dist that isolates its page', () => {
    const dist = hostedFixture();
    const headers = readFileSync(resolve(dist, '_headers'), 'utf8');
    writeFileSync(resolve(dist, '_headers'), headers.replace('/*\n', '/*\n  Cross-Origin-Embedder-Policy: require-corp\n'));
    expect(inspectHostedDist(dist, dist).errors).toEqual([
      'Hosted _headers must not send Cross-Origin-Embedder-Policy; it blocks the sign-in frame.']);
  });
});

describe('inspectHostedDist and the test-only agent driver', () => {
  it('passes a clean hosted dist', () => {
    const dist = hostedFixture();
    expect(inspectHostedDist(dist, dist)).toEqual({ errors: [], textArtifactCount: 3 });
  });

  it('fails a hosted dist that carries the driver, whatever the environment says', () => {
    const dist = hostedFixture();
    writeFileSync(resolve(dist, 'assets/installDriver-x.js'), 'window.__gimpshopDriver=Object.freeze({version:1});');
    const previous = process.env.GIMPSHOP_DRIVER_DIST;
    process.env.GIMPSHOP_DRIVER_DIST = '1';
    try {
      const { errors } = inspectHostedDist(dist, dist);
      expect(errors).toEqual(expect.arrayContaining([
        'Hosted artifact contains the test-only agent driver: assets/installDriver-x.js',
        'Shipped artifact contains the test-only agent driver: assets/installDriver-x.js',
      ]));
      expect(errors).toHaveLength(2);
    } finally {
      if (previous === undefined) delete process.env.GIMPSHOP_DRIVER_DIST;
      else process.env.GIMPSHOP_DRIVER_DIST = previous;
    }
  });
});
