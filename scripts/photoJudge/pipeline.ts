import { mkdir, readFile, writeFile, appendFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { basename, extname, join, relative, resolve } from 'node:path';
import { withLibrary } from './library';
import { expectedCastDirection, expectedClippingDirection, measureLook } from './metrics';
import { contactSheet, summary, writeIndex, type Result } from './report';
export interface Options { library: string; list?: string; out: string; limit?: number; match?: string; concurrency?: number }
export async function judge(options: Options) {
  const library = resolve(options.library), out = resolve(options.out), list = options.list ? resolve(options.list) : undefined;
  if (out === library || out.startsWith(library + '/')) throw Error('Output must be outside the photo library');
  return withLibrary(library, options.match ?? '**/*', options.limit, async files => {
    await mkdir(out, { recursive: true });
    await writeFile(join(out, 'results.jsonl'), '', { flag: 'wx' });
    const { startJudge, createJudgeWorkerContext, openPhoto, canReusePhoto, capturePhoto, requestLook, discardLook, documentStamp, REQUESTS } = await import('./browser');
    const driver = await startJudge(), rows: Result[] = [];
    const concurrency = options.concurrency ?? 1;
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 3) { await driver.close(); throw Error('Concurrency must be 1–3'); }
    let writes = Promise.resolve();
    const persist = (action: () => Promise<void>) => { const next = writes.then(action); writes = next; return next; };
    let cursor = 0;
    try {
      await writeFile(join(out, 'run.json'), JSON.stringify({ startedAt: new Date().toISOString(), concurrency, library, ...(list ? { list } : {}), environment: driver.environment, revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), files: files.map(f => relative(library, f)),
        viewport: { width: 1440, height: 900 }, thumbnailEdge: 512, requests: REQUESTS, timing: 'Real input to first draft indicator, after two animation frames; reply readiness fallback if no observed timestamp',
        network: `Only owned ${driver.origin} origin; service workers and WebSockets blocked` }, null, 2));
      const worker = async () => {
      const shared = await createJudgeWorkerContext(driver.browser, driver.origin);
      try {
      while (cursor < files.length) {
        const index = cursor++, file = files[index]!;
        const report = await driver.browser.newPage();
        let target: Awaited<ReturnType<typeof openPhoto>> | undefined;
        try {
        const photo = relative(library, file), photoId = `${String(index + 1).padStart(3, '0')}-${createHash('sha256').update(photo).digest('hex').slice(0, 10)}`;
        const sheet = `${photoId}-sheet.png`;
        let bytes: Buffer | undefined, readError: unknown;
        try { bytes = await readFile(file); } catch (error) { readError = error; }
        const sha256 = bytes ? createHash('sha256').update(bytes).digest('hex') : ''; 
        const photoRows: Result[] = [];
        const mime = /\.jpe?g$/i.test(file) ? 'jpeg' : extname(file).slice(1).toLowerCase();
        const dataUrl = bytes ? `data:image/${mime};base64,${bytes.toString('base64')}` : '';
        let original = '';
        let cachedBefore: Awaited<ReturnType<typeof capturePhoto>> | undefined;
        for (const request of REQUESTS) {
          const row: Result = { photo, sha256, width: 0, height: 0, id: request.id, label: request.label, request: request.text,
            draft: false, timeToDraftMs: null, responseMs: null, reply: '', error: null, flags: [], metrics: null, before: null, after: null, sheet };
          try {
            if (!bytes) throw readError;
            if (target && !(await canReusePhoto(target.page))) { await target.close(); target = undefined; }
            if (!target) {
              target = await openPhoto(driver.browser, dataUrl, basename(file), driver.origin, shared);
              original = await documentStamp(target.page);
              cachedBefore ??= await capturePhoto(target.page);
            }
            Object.assign(row, target.dimensions);
            const before = cachedBefore!; row.before = `${photoId}-${request.id}-before.png`;
            await writeFile(join(out, row.before), before.png);
            Object.assign(row, await requestLook(target.page, request));
            if (row.draft) {
              const after = await capturePhoto(target.page); row.after = `${photoId}-${request.id}.png`;
              await writeFile(join(out, row.after), after.png);
              row.metrics = measureLook(before, after, {
                expectedCast: expectedCastDirection(request.text),
                expectedClipping: expectedClippingDirection(request.text),
              });
              row.flags.push(...row.metrics.flags);
              if (row.timeToDraftMs! > 3000) row.flags.push('slow');
            } else { row.after = row.before; row.flags.push('refusal'); }
            const blocked = target.blocked();
            if (blocked.length || target.errors.length) throw Error([...blocked, ...target.errors].join('; '));
            if (await documentStamp(target.page) !== original) throw Error('Draft changed the canonical document or History');
            await discardLook(target.page);
            if (await documentStamp(target.page) !== original) throw Error('Discard changed the canonical document or History');
            if (!row.draft) { await target.close(); target = undefined; }
          } catch (error) { row.error = String(error); row.flags.push('error'); await target?.close(); target = undefined; }
          await persist(async () => { await appendFile(join(out, 'results.jsonl'), JSON.stringify(row) + '\n'); rows.push(row); }); photoRows.push(row);
        }
        await contactSheet(report, out, photoRows); await persist(() => writeIndex(out, rows));
        console.log(JSON.stringify({ progress: `${index + 1}/${files.length}`, photo, ...summary(photoRows) }));
        } finally { await target?.close(); await report.close(); }
      }
      } finally { await shared.close(); }
      };
      const workers = await Promise.allSettled(Array.from({ length: concurrency }, () => worker()));
      const failure = workers.find(result => result.status === 'rejected');
      if (failure?.status === 'rejected') throw failure.reason;
      await writes;
      const order = new Map(files.map((file, i) => [relative(library, file), i]));
      rows.sort((a, b) => order.get(a.photo)! - order.get(b.photo)! || REQUESTS.findIndex(r => r.id === a.id) - REQUESTS.findIndex(r => r.id === b.id));
      await writeFile(join(out, 'results.jsonl'), rows.map(row => JSON.stringify(row) + '\n').join(''));
      await writeIndex(out, rows);
      console.log(JSON.stringify({ out, ...summary(rows) })); return summary(rows);
    } finally { await driver.close(); }
  }, console.log, list);
}
