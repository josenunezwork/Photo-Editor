/**
 * A persistent, on-disk cache of SAM 3.1 text answers for eval tools. It wraps a segmenter (normally the native
 * `Sam31Runner`) behind the same `segment(request, signal)` seam the worker's scene tools use, so a replay that asks the
 * same noun of the same photo again, in this run or a later one, reads the stored answer instead of running SAM.
 *
 * Keyed like `Sam31TextCache` (`scripts/generalImageWorker/sam31TextCache.ts`): (source sha256, width, height, text),
 * plus the SAM build (protocol version, model id, checkpoint sha256), so a new model never answers from an old entry.
 * Only text questions are cached; box and point questions pass through. Only answers that parse and match the request
 * (id, digest, size) are stored. Entries are written to a temp file and renamed; an unreadable or mismatched entry is a
 * miss. The directory must not name held-out data. The cache stores masks of private photos: keep it outside git.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  parseSam31Response, SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION,
  type Sam31Request, type Sam31Response, type Sam31TextRequest,
} from '@/lib/segmentation/sam31Protocol';

const HELD_OUT = /hold[-_]?out|held[-_]?out/iu;

/** The SAM build the entries belong to; part of every key. */
export const SAM_TEXT_DISK_CACHE_BUILD = `${SAM31_VERSION}|${SAM31_MODEL_ID}|${SAM31_CHECKPOINT_SHA256}`;

export interface DiskCachedSegmenter {
  segment(request: Sam31Request, signal: AbortSignal): Promise<Sam31Response>;
  readonly failed?: boolean;
}

export interface SamTextDiskCacheOptions {
  readonly dir: string;
  readonly inner: DiskCachedSegmenter;
  /** Overrides the SAM build in the key (tests). */
  readonly build?: string;
  readonly now?: () => number;
}

export function samTextDiskCacheKey(build: string, request: Pick<Sam31TextRequest, 'source' | 'text'>): string {
  const { source, text } = request;
  return createHash('sha256').update(JSON.stringify([build, source.sha256, source.width, source.height, text])).digest('hex');
}

function refuseHeldOut(path: string): void {
  if (HELD_OUT.test(path)) throw new Error('The SAM text disk cache accepts development paths only.');
}

interface StoredEntry { readonly key: string; readonly response: Sam31Response }

export class SamTextDiskCache implements DiskCachedSegmenter {
  hits = 0;
  misses = 0;
  passedThrough = 0;
  /** Wall seconds of each question that reached the inner segmenter (misses and pass-throughs). */
  readonly samSeconds: number[] = [];

  private constructor(private readonly dir: string, private readonly options: SamTextDiskCacheOptions) {}

  /** Refuses held-out paths before and after symlinks, then creates the directory. */
  static async open(options: SamTextDiskCacheOptions): Promise<SamTextDiskCache> {
    const absolute = resolve(options.dir);
    refuseHeldOut(absolute);
    await mkdir(absolute, { recursive: true });
    const real = await realpath(absolute);
    refuseHeldOut(real);
    return new SamTextDiskCache(real, options);
  }

  get failed(): boolean { return this.options.inner.failed === true; }

  private get build(): string { return this.options.build ?? SAM_TEXT_DISK_CACHE_BUILD; }

  private pathOf(key: string): string { return join(this.dir, key.slice(0, 2), `${key}.json.gz`); }

  private async timed(request: Sam31Request, signal: AbortSignal): Promise<Sam31Response> {
    const now = this.options.now ?? (() => performance.now());
    const started = now();
    const response = await this.options.inner.segment(request, signal);
    this.samSeconds.push((now() - started) / 1000);
    return response;
  }

  private async read(key: string, request: Sam31TextRequest): Promise<Sam31Response | undefined> {
    let stored: StoredEntry;
    try {
      stored = JSON.parse(gunzipSync(await readFile(this.pathOf(key))).toString('utf8')) as StoredEntry;
    } catch {
      return undefined;
    }
    if (!stored || stored.key !== key) return undefined;
    const response = parseSam31Response({ ...stored.response, requestId: request.requestId });
    if (!response || response.mode !== 'text' || response.sourceSha256 !== request.source.sha256
      || response.width !== request.source.width || response.height !== request.source.height) return undefined;
    return response;
  }

  async segment(request: Sam31Request, signal: AbortSignal): Promise<Sam31Response> {
    if (request.mode !== 'text') {
      this.passedThrough += 1;
      return this.timed(request, signal);
    }
    const key = samTextDiskCacheKey(this.build, request);
    const known = await this.read(key, request);
    if (known) {
      this.hits += 1;
      return known;
    }
    this.misses += 1;
    const response = await this.timed(request, signal);
    const parsed = parseSam31Response(response);
    if (parsed && parsed.mode === 'text' && parsed.requestId === request.requestId && parsed.sourceSha256 === request.source.sha256
      && parsed.width === request.source.width && parsed.height === request.source.height && !signal.aborted) {
      const path = this.pathOf(key);
      await mkdir(join(this.dir, key.slice(0, 2)), { recursive: true });
      const temporary = `${path}.${randomUUID()}.tmp`;
      await writeFile(temporary, gzipSync(Buffer.from(JSON.stringify({ key, response: parsed } satisfies StoredEntry), 'utf8'), { level: 1 }));
      await rename(temporary, path);
    }
    return response;
  }
}
