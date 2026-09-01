import { closeSync, fstatSync, readFileSync } from 'node:fs';
import { mkdtemp, open, rm, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export const LIVE_BROWSER_EVALUATION_ADMISSION_VERSION = 1;
export const LIVE_BROWSER_EVALUATION_METADATA_PROBE_TITLE =
  'provider-free live admission metadata reaches the Playwright worker';
const ADMISSION_LIFETIME_MS = 10 * 60 * 1_000;
const ADMISSION_PREFIX = 'gimpshop-agent-live-admission-';

interface LiveBrowserEvaluationAdmissionPayload {
  readonly expiresAt: number;
  readonly title: string;
  readonly version: typeof LIVE_BROWSER_EVALUATION_ADMISSION_VERSION;
}

export interface LiveBrowserEvaluationAdmission {
  readonly dispose: () => Promise<void>;
  readonly fileDescriptor: number;
}

interface LiveBrowserEvaluationAdmissionDependencies {
  readonly makeTemporaryDirectory?: (prefix: string) => Promise<string>;
}

function hasExactAdmissionKeys(
  value: Record<string, unknown>,
): value is Record<keyof LiveBrowserEvaluationAdmissionPayload, unknown> {
  return (
    JSON.stringify(Object.keys(value).sort()) ===
    JSON.stringify(['expiresAt', 'title', 'version'])
  );
}

function isValidAdmissionTitle(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= 256 &&
    value.trim() === value &&
    !/[\u0000-\u001f\u007f]/u.test(value)
  );
}

/**
 * Creates a title-bound, short-lived admission as an unlinked read-only file.
 * The wrapper passes its open descriptor to the Playwright parent as fd 3.
 * No path, nonce, provider credential, or reusable bearer value enters the
 * child environment; the config consumes the descriptor once before workers
 * are collected.
 *
 * This prevents ambient-marker and broad-script mistakes. It is not a security
 * boundary against a local user who can edit the repository or deliberately
 * construct inherited process descriptors.
 */
export async function createLiveBrowserEvaluationAdmission(
  title: string,
  now = Date.now(),
  dependencies: LiveBrowserEvaluationAdmissionDependencies = {},
): Promise<LiveBrowserEvaluationAdmission> {
  if (
    !isValidAdmissionTitle(title) ||
    !Number.isSafeInteger(now) ||
    now < 0 ||
    now > Number.MAX_SAFE_INTEGER - ADMISSION_LIFETIME_MS
  ) {
    throw new Error('Live browser evaluation admission title or time is invalid.');
  }
  const directory = await (dependencies.makeTemporaryDirectory ?? mkdtemp)(
    join(tmpdir(), ADMISSION_PREFIX),
  );
  const filePath = join(directory, 'admission.json');
  const payload: LiveBrowserEvaluationAdmissionPayload = Object.freeze({
    expiresAt: now + ADMISSION_LIFETIME_MS,
    title,
    version: LIVE_BROWSER_EVALUATION_ADMISSION_VERSION,
  });
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    await writeFile(filePath, JSON.stringify(payload), {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    });
    handle = await open(filePath, 'r');
    await unlink(filePath);
    await rm(directory, { force: true, recursive: true });
  } catch (error: unknown) {
    await handle?.close().catch(() => undefined);
    await rm(directory, { force: true, recursive: true });
    throw error;
  }
  return Object.freeze({
    dispose: () => handle.close(),
    fileDescriptor: handle.fd,
  });
}

/**
 * Consumes and validates one inherited descriptor. Reading advances its shared
 * file offset to EOF, so another config load cannot reuse the same admission.
 */
export function consumeLiveBrowserEvaluationAdmissionTitle(
  fileDescriptor: number,
  now = Date.now(),
  closeAfterRead = true,
): string | null {
  if (!Number.isSafeInteger(fileDescriptor) || fileDescriptor < 3) return null;
  let shouldClose = false;
  try {
    if (!Number.isSafeInteger(now) || now < 0) return null;
    const file = fstatSync(fileDescriptor);
    if (!file.isFile()) return null;
    shouldClose = true;
    if (file.size < 1 || file.size > 4_096) return null;
    if (process.platform !== 'win32' && (file.mode & 0o077) !== 0) return null;
    const raw = readFileSync(fileDescriptor, 'utf8');
    if (!raw) return null;
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    if (!hasExactAdmissionKeys(record)) return null;
    if (
      record.version !== LIVE_BROWSER_EVALUATION_ADMISSION_VERSION ||
      !isValidAdmissionTitle(record.title) ||
      typeof record.expiresAt !== 'number' ||
      !Number.isSafeInteger(record.expiresAt) ||
      record.expiresAt < now ||
      record.expiresAt > now + ADMISSION_LIFETIME_MS
    )
      return null;
    return record.title;
  } catch {
    return null;
  } finally {
    if (closeAfterRead && shouldClose) {
      try {
        closeSync(fileDescriptor);
      } catch {
        // A missing/closed descriptor is already a failed admission.
      }
    }
  }
}
