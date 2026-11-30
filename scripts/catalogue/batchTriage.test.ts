import { mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { writeBatchTriage, type TriagePhoto } from './batchTriage';

it('publishes an offline, escaped contact sheet ordered by status and measured severity', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = await mkdtemp(resolve('.tmp/batch-triage-'));
  const before = resolve('scripts/catalogue/fixtures/inputs/SKU-002__01.jpg');
  const row = (photo: string, status: TriagePhoto['status'], severity: number, reason = 'Margins'): TriagePhoto =>
    ({ photo, before, after: status === 'failed' ? undefined : before, status, action: 'Checked', stage: 'layout', severity: [severity], reasons: [reason], durationMs: severity });
  try {
    const rows = [row('mild.jpg', 'review', 1), row('severe.jpg', 'review', 8, 'Margins <script>'),
      row('failed.jpg', 'failed', 2), row('done.jpg', 'completed', 3)];
    await writeBatchTriage(root, 'Batch <catalogue>', rows);
    const thumbnails = join(root, '.batch-thumbnails');
    const names = await readdir(thumbnails);
    expect(names).toHaveLength(1);
    const cached = join(thumbnails, names[0]!);
    const first = await stat(cached);
    await writeBatchTriage(root, 'Batch <catalogue>', rows);
    expect((await stat(cached)).ino).toBe(first.ino);
    const document = await readFile(join(root, 'triage.html'), 'utf8');
    const report = JSON.parse(await readFile(join(root, 'triage.json'), 'utf8'));
    expect(report.rows.map((entry: TriagePhoto) => entry.photo)).toEqual(['failed.jpg', 'severe.jpg', 'mild.jpg', 'done.jpg']);
    expect(report.counts).toEqual({ failed: 1, review: 2, abstained: 0, completed: 1 });
    expect(report.stageTimes.layout).toEqual({ count: 4, p50Ms: 2, p95Ms: 8, maxMs: 8 });
    expect(document).toContain('Margins &lt;script&gt;');
    expect(document).toContain('width="144" height="108" src="data:image/jpeg;base64,');
    expect(document.match(/<img /gu)).toHaveLength(7);
    expect(document).not.toMatch(/(?:src|href)="(?:https?:)?\/\//u);
    expect(document.indexOf('severe.jpg')).toBeLessThan(document.indexOf('mild.jpg'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
