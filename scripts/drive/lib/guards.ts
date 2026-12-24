// Path and URL refusals for `app:drive`. Pure: no file system, no network.
import { isAbsolute, relative, resolve, sep } from 'node:path';

import { isLoopbackHost } from '../../bench/speed/core';

const HELD_OUT = /hold[-_ ]?out|held[-_ ]?out/iu;
const FIXTURE_PHOTOS = /tests[/\\]fixtures[/\\]photos/iu;

/** Throws on a path that names held-out data or the fixture photo folder. */
export function refuseHeldOutPath(value: string, what = 'path'): string {
  if (HELD_OUT.test(value)) throw new Error(`Refusing ${what} "${value}": it names held-out data.`);
  if (FIXTURE_PHOTOS.test(value)) throw new Error(`Refusing ${what} "${value}": app:drive never touches tests/fixtures/photos.`);
  return value;
}

/** Only http(s) URLs on this machine. Returns the normalised href, always ending in `/` for a bare origin. */
export function requireDriveUrl(raw: string, flag = '--url'): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${flag} is not a URL: ${raw}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`${flag} must be http(s).`);
  if (!isLoopbackHost(url.hostname)) throw new Error(`${flag} must point at this machine (127.0.0.1, localhost or [::1]).`);
  return url.href;
}

/** This machine: localhost, *.localhost, 127.0.0.1 or [::1]. */
export function isDriveLoopbackHost(hostname: string): boolean {
  return isLoopbackHost(hostname) || hostname.endsWith('.localhost');
}

/** One exact host name for the allow list. No wildcard, URL or port: each host let through is named. */
export function parseAllowHost(raw: string, what = '--allow-host'): string {
  const host = raw.trim().toLowerCase();
  if (host.length > 253 || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u.test(host)) {
    throw new Error(`${what} needs one exact host name such as models.example.com, with no wildcard, scheme, port or path (got "${raw}").`);
  }
  return host;
}

/** True when a request URL stays on this machine. Only http(s) and ws(s) can leave it. */
export function isLocalRequestUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return true;
  }
  if (!/^(?:https?|wss?):$/u.test(url.protocol)) return true;
  return isDriveLoopbackHost(url.hostname);
}

/**
 * The output directory, absolute. Refuses held-out and fixture-photo paths, and anything under the repo's
 * `.artifacts/` (not git-ignored; the repo is public).
 */
export function refuseOutDir(dir: string, repoRoot: string): string {
  refuseHeldOutPath(dir, '--out');
  const absolute = resolve(repoRoot, dir);
  refuseHeldOutPath(absolute, '--out');
  const fromRepo = relative(resolve(repoRoot), absolute);
  const inside = fromRepo !== '' && !fromRepo.startsWith('..') && !isAbsolute(fromRepo);
  if (inside && (fromRepo === '.artifacts' || fromRepo.startsWith(`.artifacts${sep}`))) {
    throw new Error(`Refusing --out "${dir}": .artifacts/ is committed; use .tmp/ or a folder outside the repo.`);
  }
  if (fromRepo === '') throw new Error('Refusing --out: the repo root itself.');
  return absolute;
}
