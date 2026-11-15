import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { writeIndex, NO_DRAFT_MEANING, type Result } from './report';
it('puts review counts before expandable timing detail and escapes photo/reply text', async () => {
  const out = await mkdtemp(join(tmpdir(), 'photo-judge-report-'));
  try {
    const row: Result = { photo: '<unsafe>.jpg', sha256: 'hash', width: 4000, height: 3000, id: 'test', label: 'Look', request: 'test',
      draft: false, timeToDraftMs: null, responseMs: 200, reply: '<script>bad</script>', error: null, flags: ['refusal'], metrics: null, before: null, after: null, sheet: 'sheet.png' };
    await writeIndex(out, [row]);
    const html = await readFile(join(out, 'index.html'), 'utf8');
    expect(html.indexOf('Review flag counts')).toBeLessThan(html.indexOf('Draft timing by photograph size'));
    expect(html).toContain('<summary>Draft timing by photograph size</summary>');
    expect(html).toContain(NO_DRAFT_MEANING);
    expect(html).toContain('&lt;unsafe&gt;.jpg'); expect(html).not.toContain('<script>');
    expect(JSON.parse(await readFile(join(out, 'summary.json'), 'utf8'))).toMatchObject({ photos: 1, errors: 0, refusals: 1 });
  } finally { await rm(out, { recursive: true, force: true }); }
});
