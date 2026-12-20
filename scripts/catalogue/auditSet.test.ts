import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveLocalMethodInvocation } from '@/lib/automation/generalImage/methodInvocation';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import {
  AUDIT_SET_USAGE, auditCatalogueSet, downscaleForSetMeasure, evenlySpaced, folderCanvasEdge, formatAuditTable, parseAuditSetArgs,
  runAuditSetCommand, tooSmallUnlock,
} from './auditSet';
import { USAGE } from './args';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

type Rgb = readonly [number, number, number];
/** A flat backdrop with one product rectangle; `top` is its top margin in pixels. */
function photo(size: number, bg: Rgb, fg: Rgb, top = Math.round(size * 0.1)) {
  const data = new Uint8Array(size * size * 4);
  const left = Math.round(size * 0.3);
  const right = size - left;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const inside = x >= left && x < right && y >= top && y < size - top;
    const c = inside ? fg : bg;
    const p = (y * size + x) * 4;
    data[p] = c[0]; data[p + 1] = c[1]; data[p + 2] = c[2]; data[p + 3] = 255;
  }
  return encodeRgba8Png({ width: size, height: size, data });
}

async function folder(files: Record<string, Uint8Array | string>) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/audit-set-test-')); roots.push(root);
  const input = join(root, 'input'); await mkdir(input);
  for (const [name, bytes] of Object.entries(files)) await writeFile(join(input, name), bytes);
  return { root, input };
}

const WARM: Rgb = [0xf4, 0xf2, 0xee];
const FG: readonly Rgb[] = [[40, 90, 160], [180, 60, 50], [60, 140, 70], [200, 150, 30], [120, 50, 140]];

describe('audit-set', () => {
  it('derives the target from samples and lists drift rows with reasons and $0 unlocks', async () => {
    const files: Record<string, Uint8Array> = {};
    FG.forEach((fg, i) => { files[`a${i}.png`] = photo(1000, WARM, fg); });
    files['odd-backdrop.png'] = photo(1000, [40, 70, 120], FG[0]!);
    files['tiny.png'] = photo(320, WARM, FG[1]!);
    const { root, input } = await folder(files);
    const audit = await auditCatalogueSet({ input, out: join(root, 'out') });

    expect(audit).toMatchObject({ schema: 'catalogue-set-audit-v1', count: 7, measured: 7, providerSpend: 0, providerRequests: 0 });
    expect(audit.target?.target).toMatchObject({ width: 1000, height: 1000, background: '#f4f2ee', whenTooSmall: 'keep-size' });
    const byName = Object.fromEntries(audit.drift.map(row => [row.source, row]));
    expect(byName['odd-backdrop.png']!.reasons.join(' ')).toContain('backdrop differs');
    expect(byName['odd-backdrop.png']!.unlocks[0]).toContain('Recolour the backdrop');
    expect(byName['tiny.png']!.reasons.join(' ')).toContain('source long edge 320 px');
    expect(byName['a0.png']).toBeUndefined();
    expect(audit.setSummary.schema).toBe('catalogue-set-metrics-v1');
    expect(audit.setSummary.count).toBe(7);
    expect(JSON.parse(await readFile(join(root, 'out/set-audit.json'), 'utf8'))).toEqual(JSON.parse(JSON.stringify(audit)));
    expect(formatAuditTable(audit)).toMatch(/odd-backdrop\.png \| backdrop differs/u);
  });

  it('measures at most --limit rows but still checks every header for size drift', async () => {
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 9; i++) files[`p${String(i).padStart(2, '0')}.png`] = photo(1000, WARM, FG[i % 5]!);
    files['p09.png'] = photo(300, WARM, FG[0]!);
    const { input } = await folder(files);
    const audit = await auditCatalogueSet({ input, limit: 5 });
    expect(audit).toMatchObject({ count: 10, measured: 5 });
    expect(audit.notes.join(' ')).toContain('Measured 5 of 10');
    expect(audit.drift.map(row => row.source)).toContain('p09.png');
  });

  it('says so instead of deriving a target from fewer than three measurable photos', async () => {
    const { input } = await folder({ 'a.png': photo(800, WARM, FG[0]!), 'b.png': photo(800, WARM, FG[1]!), 'c.jpg': 'not an image' });
    const audit = await auditCatalogueSet({ input });
    expect(audit.target).toBeNull();
    expect(audit.unreadable.map(row => row.source)).toEqual(['c.jpg']);
    expect(audit.notes.join(' ')).toContain('3 are needed');
  });

  it('refuses held-out and fixture paths and bad arguments', async () => {
    await expect(auditCatalogueSet({ input: '/tmp/heldout-photos' })).rejects.toThrow(/held-out/u);
    await expect(auditCatalogueSet({ input: 'tests/fixtures/photos' })).rejects.toThrow(/fixture/u);
    const { input } = await folder({ 'a.png': photo(600, WARM, FG[0]!) });
    await expect(auditCatalogueSet({ input, out: join(input, 'inside') })).rejects.toThrow(/separate/u);
    await expect(auditCatalogueSet({ input, limit: 2 })).rejects.toThrow(/--limit/u);
    expect(() => parseAuditSetArgs(['--bogus', '1'])).toThrow(/Unknown option/u);
    expect(() => parseAuditSetArgs([])).toThrow(/--in is required/u);
    expect(parseAuditSetArgs(['--in', 'x', '--limit', '7'])).toEqual({ input: 'x', limit: 7 });
  });

  it('helpers: even spacing, box downscale and the shared canvas rule', () => {
    expect(evenlySpaced([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4)).toEqual([1, 4, 7, 10]);
    expect(evenlySpaced([1, 2], 5)).toEqual([1, 2]);
    const big = downscaleForSetMeasure(2048, 1024, new Uint8Array(2048 * 1024 * 4).fill(200));
    expect(big).toMatchObject({ width: 512, height: 256 });
    expect(big.data[0]).toBe(200);
    expect(folderCanvasEdge([1000, 1000, 1000])).toBe(1000);
    expect(folderCanvasEdge([2400, 2600, 3000])).toBe(2000);
  });

  it('--help prints the usage and does not run an audit', async () => {
    const out: string[] = [];
    const err: string[] = [];
    await runAuditSetCommand(['--help'], { out: line => out.push(line), err: line => err.push(line) });
    expect(out).toEqual([AUDIT_SET_USAGE]);
    expect(err).toEqual([]);
    expect(() => parseAuditSetArgs(['--bogus'])).toThrow(/Unknown option/u);
  });

  it('the prepare usage and the method alias name audit-set', () => {
    expect(USAGE).toContain('audit-set --in DIR');
    expect(AUDIT_SET_USAGE).toContain('npm run catalogue:prepare -- audit-set');
  });

  it('too-small advice never recommends a canvas the enlargement limit forbids', () => {
    expect(tooSmallUnlock(600, 1.25)).toMatch(/cleaner original/u);
    expect(tooSmallUnlock(600, 1.25)).not.toMatch(/\d+ px canvas/u);
    expect(tooSmallUnlock(799, 1.25)).toMatch(/cleaner original/u);
    expect(tooSmallUnlock(800, 1.25)).toContain('fit a 1000 px canvas');
    expect(tooSmallUnlock(1300, 1.25)).toContain('fit a 1600 px canvas');
    expect(tooSmallUnlock(1900, 1.25)).toContain('fit a 2000 px canvas');
  });

  it('a 600 px thumbnail in an audited set gets a cleaner-original line', async () => {
    const files: Record<string, Uint8Array> = {};
    FG.forEach((fg, i) => { files[`a${i}.png`] = photo(1000, WARM, fg); });
    files['thumb.png'] = photo(600, WARM, FG[1]!);
    const { input } = await folder(files);
    const audit = await auditCatalogueSet({ input });
    const row = audit.drift.find(r => r.source === 'thumb.png')!;
    expect(row.unlocks.join(' ')).toMatch(/cleaner original/u);
    expect(row.unlocks.join(' ')).not.toMatch(/\d+ px canvas/u);
  });

  it('lists unmeasured unreadable headers, other photo formats and subfolders instead of dropping them silently', async () => {
    const files: Record<string, Uint8Array | string> = {};
    for (let i = 0; i < 6; i++) files[`p${i}.png`] = photo(800, WARM, FG[i % FG.length]!);
    Object.assign(files, { 'p2-zero.jpg': '', 'shot.avif': 'w', 'scan.tif': 't', 'notes.txt': 'n', '.DS_Store': 'd' });
    const { input } = await folder(files);
    await mkdir(join(input, 'more'));
    const audit = await auditCatalogueSet({ input, limit: 3 });
    expect(audit.unreadable).toEqual([
      { source: 'p2-zero.jpg', reason: 'header-unreadable: empty, damaged or not a PNG, JPEG, WebP or HEIC' },
      { source: 'more/', reason: 'subfolder-not-read' },
      { source: 'scan.tif', reason: 'unsupported-format' },
      { source: 'shot.avif', reason: 'unsupported-format' },
    ]);
    expect(audit.notes.join(' ')).toContain('Measured 3 of 7');
  });

  it('ten 1000 px headers plus one unreadable give the same edge from the audit and the release default', async () => {
    const files: Record<string, Uint8Array | string> = {};
    for (let i = 0; i < 10; i++) files[`p${String(i).padStart(2, '0')}.png`] = photo(1000, WARM, FG[i % FG.length]!);
    files['zz-bad.png'] = 'not an image at all';
    const { input } = await folder(files);
    const audit = await auditCatalogueSet({ input });
    expect(audit.unreadable.map(u => u.source)).toEqual(['zz-bad.png']);
    const headerEdges: (number | null)[] = [...Array(10).fill(1000), null];
    expect(folderCanvasEdge(headerEdges)).toBe(1000);
    expect(audit.target?.target.height).toBe(folderCanvasEdge(headerEdges));
    expect(folderCanvasEdge([null, null, null])).toBe(2000);
    expect(folderCanvasEdge([])).toBe(2000);
    expect(folderCanvasEdge([1000, 1000])).toBe(1000);
  });
  it('the worked example in the manual is the table the tool prints for synthetic sizes', async () => {
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 12; i++) files[`img-0${String(i + 1).padStart(2, '0')}.png`] = photo(1600, WARM, FG[i % FG.length]!);
    files['img-017.png'] = photo(1600, [40, 70, 120], FG[0]!);
    files['img-093.png'] = photo(600, WARM, FG[1]!);
    files['img-101.png'] = photo(1100, WARM, FG[2]!);
    // 1300 x 1.25 = 1625 reaches a 1600 px canvas, so the audit never lists such a source.
    files['img-102.png'] = photo(1300, WARM, FG[3]!);
    const { input } = await folder(files);
    const audit = await auditCatalogueSet({ input });
    expect(audit.target?.target.height).toBe(1600);
    expect(audit.drift.map(row => row.source)).not.toContain('img-102.png');
    const printed = formatAuditTable(audit).split('\n');
    const printedTable = printed.slice(printed.indexOf('Photo | Why | $0 unlock'));
    const manual = await readFile('docs/manual/catalogue.md', 'utf8');
    const block = /```text\nSet audit:[^\n]*\n(?:[^`]*?)(Photo \| Why \| \$0 unlock\n[^`]*?)```/u.exec(manual);
    expect(block, 'the worked example block is missing from the manual').not.toBeNull();
    expect(block![1]!.trimEnd().split('\n')).toEqual(printedTable);
  });

  it('--write-look writes a runnable Look matching the derived target and refuses bad paths or too few samples', async () => {
    const files: Record<string, Uint8Array> = {};
    FG.forEach((fg, i) => { files[`a${i}.png`] = photo(1000, WARM, fg); });
    files['tiny.png'] = photo(320, WARM, FG[1]!);
    const { root, input } = await folder(files);
    const lookPath = join(root, 'derived-shop.look.json');
    const outDir = join(root, 'out');
    const audit = await auditCatalogueSet({ input, out: outDir, writeLook: lookPath });

    expect(audit.look).toEqual({ file: lookPath, methodDigest: expect.stringMatching(/^[a-f0-9]{64}$/u) });
    expect(formatAuditTable(audit)).toContain(`Look written: ${lookPath}`);
    const savedLook = JSON.parse(await readFile(lookPath, 'utf8'));
    const invocation = await resolveLocalMethodInvocation(savedLook);
    expect(invocation.methodDigest).toBe(audit.look!.methodDigest);
    expect(invocation.method.artifact.targetProfile).toMatchObject({
      width: audit.target!.target.width,
      height: audit.target!.target.height,
      background: audit.target!.target.background,
      shadow: audit.target!.target.shadow,
    });
    expect(invocation.parameters).toEqual({ margin: audit.target!.target.margin });
    expect(invocation.method.artifact).toMatchObject({
      maxEnlargement: audit.target!.target.maxEnlargement,
      whenTooSmall: audit.target!.target.whenTooSmall,
    });
    expect(JSON.parse(await readFile(join(outDir, 'set-audit.json'), 'utf8')).look).toEqual(audit.look);

    // Refuses overwriting an existing Look, non-.look.json names, paths inside --in, and held-out paths.
    await expect(auditCatalogueSet({ input, writeLook: lookPath })).rejects.toThrow(/existing files are not overwritten/i);
    await expect(auditCatalogueSet({ input, writeLook: join(root, 'bad.json') })).rejects.toThrow(/\.look\.json/);
    await expect(auditCatalogueSet({ input, writeLook: join(input, 'inside.look.json') })).rejects.toThrow(/separate/i);
    await expect(auditCatalogueSet({ input, writeLook: join(root, 'heldout.look.json') })).rejects.toThrow(/held-out/i);
    expect(parseAuditSetArgs(['--in', input, '--write-look', lookPath])).toEqual({ input, writeLook: lookPath });

    // Refuses when fewer than 3 photos are measurable and leaves no Look file behind.
    const small = await folder({ 'a.png': photo(800, WARM, FG[0]!), 'b.png': photo(800, WARM, FG[1]!) });
    const missingLook = join(small.root, 'none.look.json');
    await expect(auditCatalogueSet({ input: small.input, writeLook: missingLook })).rejects.toThrow(/at least 3 measurable photos/i);
    await expect(access(missingLook)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
