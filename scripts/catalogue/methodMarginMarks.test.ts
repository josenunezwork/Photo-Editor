import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as marks from '@/lib/automation/generalImage/methodBrandMarks';
import { paintRect } from '@/lib/automation/generalImage/methodLocalMarginTextTestFixtures';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { writeMethodMarginMarks } from './methodMarginMarks';

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

async function setup() {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'method-margin-'));
  roots.push(root);
  const input = join(root, 'in');
  await mkdir(input);
  const rgba = new Uint8Array(600 * 600 * 4).fill(255);
  paintRect(rgba, 600, 290, 60, 240, 480, [68, 76, 88]);
  for (let index = 0; index < 8; index++) {
    const x = 36 + index * 15;
    paintRect(rgba, 600, x, 200, 2, 18, [90, 90, 90]);
    paintRect(rgba, 600, x, 200 + (index % 3) * 8, 10, 2, [90, 90, 90]);
  }
  const photo = join(input, 'caption.png');
  await writeFile(photo, encodeRgba8Png({ width: 600, height: 600, data: rgba }));
  return { root, input, photo, out: join(root, 'proposal.json'), contactSheet: join(root, 'marks.html') };
}

it('publishes a contact sheet and an empty approval list with exit 2 even when only one mark is proposed', async () => {
  const options = await setup();
  const result = await writeMethodMarginMarks(options);
  expect(result.exitCode).toBe(2);
  const json = JSON.parse(await readFile(options.out, 'utf8'));
  expect(json).toMatchObject({ schema: 'method-margin-marks-v1', approved: [], leaveOut: null,
    groups: [{ ambiguous: false, photoIds: ['caption.png'] }] });
  expect(json.groups).toHaveLength(1);
  expect(await readFile(options.contactSheet, 'utf8')).toContain(json.groups[0].id);
  await expect(writeMethodMarginMarks(options)).rejects.toThrow(/new path/i);
});

it('writes only the named approval and records the PNG and set digests', async () => {
  const options = await setup();
  const original = marks.groupProposedMarginMarks;
  vi.spyOn(marks, 'groupProposedMarginMarks').mockImplementation(entries => {
    const grouped = original(entries);
    const first = grouped.groups[0]!;
    const other = { ...first, id: 'other', crop: { ...first.crop, rgba: first.crop.rgba.map((v, i) => i % 4 === 3 ? v : 255 - v) } };
    return { ...grouped, groups: [...grouped.groups, other] };
  });
  const proposal = await writeMethodMarginMarks(options);
  expect(proposal.groups).toHaveLength(2);
  const approvedOut = join(options.root, 'approved.json');
  const result = await writeMethodMarginMarks({
    ...options, out: approvedOut, contactSheet: join(options.root, 'approved.html'), approveIds: [proposal.groups[0]!.id],
  });
  expect(result.exitCode).toBe(0);
  const { approved, leaveOut } = JSON.parse(await readFile(approvedOut, 'utf8'));
  expect(approved).toHaveLength(1);
  expect(approved[0].sha256).toBe(createHash('sha256').update(Buffer.from(approved[0].pngBase64, 'base64')).digest('hex'));
  expect(leaveOut).toBe((await marks.buildApprovedMarginTextSetting(approved)).leaveOut);
});

it('refuses unknown and ambiguous IDs without publishing either artifact', async () => {
  const options = await setup();
  const original = marks.groupProposedMarginMarks;
  vi.spyOn(marks, 'groupProposedMarginMarks').mockImplementation(entries => {
    const grouped = original(entries);
    return { ...grouped, groups: grouped.groups.map(group => ({ ...group, ambiguous: true })) };
  });
  const sheet = await writeMethodMarginMarks(options);
  expect(sheet.groups[0]).toMatchObject({ ambiguous: true });
  const fresh = { ...options, out: join(options.root, 'refused.json'), contactSheet: join(options.root, 'refused.html') };
  await expect(writeMethodMarginMarks({ ...fresh, approveIds: ['missing'] })).rejects.toThrow(/unknown/i);
  await expect(writeMethodMarginMarks({ ...fresh, approveIds: [sheet.groups[0]!.id] })).rejects.toThrow(/ambiguous/i);
  await expect(access(fresh.out)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(access(fresh.contactSheet)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('refuses symlinked photos, output parents, and held-out paths before writing', async () => {
  const options = await setup();
  const link = join(options.root, 'alias');
  await symlink(options.input, link);
  await expect(writeMethodMarginMarks({ ...options, input: link })).rejects.toThrow(/symlink/i);
  await expect(writeMethodMarginMarks({ ...options, contactSheet: join(link, 'marks.html') })).rejects.toThrow(/symlink/i);
  await symlink(options.photo, join(options.input, 'alias.png'));
  await expect(writeMethodMarginMarks(options)).rejects.toThrow(/symlink/i);
  for (const path of ['holdout.jpg', 'HeLdOuT', 'hold-out']) {
    await expect(writeMethodMarginMarks({ ...options, input: join(options.root, path) })).rejects.toThrow(/held.out/i);
  }
  await expect(access(options.out)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('tells the person to choose fewer groups when the combined byte cap is exceeded', async () => {
  const options = await setup();
  vi.spyOn(marks, 'groupProposedMarginMarks').mockImplementation(() => {
    const groups = Array.from({ length: 4 }, (_, index) => {
      const rgba = new Uint8Array(90 * 90 * 4);
      let seed = index + 1;
      for (let i = 0; i < rgba.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        rgba[i] = i % 4 === 3 ? 255 : seed >>> 24;
      }
      return { id: String(index), crop: { width: 90, height: 90, rgba }, photoIds: ['caption.png'] };
    });
    return { overflow: false, groups, photoMarkIds: new Map() };
  });
  const proposal = await writeMethodMarginMarks(options);
  const fresh = { ...options, out: join(options.root, 'refused.json'), contactSheet: join(options.root, 'refused.html') };
  await expect(writeMethodMarginMarks({ ...fresh, approveIds: proposal.groups.map(group => group.id) }))
    .rejects.toThrow(/storage limit.*fewer/i);
  await expect(access(fresh.out)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('refuses a proposal that exceeds the reviewable mark count', async () => {
  const options = await setup();
  const original = marks.groupProposedMarginMarks;
  vi.spyOn(marks, 'groupProposedMarginMarks').mockImplementation(entries => original(entries, 0));
  await expect(writeMethodMarginMarks(options)).rejects.toThrow(/too many.*smaller/i);
  await expect(access(options.out)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('skips dotfiles, admits jpe/heic/heif/dng extensions, and logs [i/N] progress to stderr', async () => {
  const options = await setup();
  await mkdir(join(options.input, '.hidden-dir'));
  await writeFile(join(options.input, '.DS_Store'), 'junk');
  await writeFile(join(options.input, '._caption.png'), 'appledouble');
  await writeFile(join(options.input, '.hidden-dir', 'ignored.png'), 'nested-hidden');
  for (const name of ['extra.jpe', 'extra.heic', 'extra.heif', 'extra.dng']) {
    await writeFile(join(options.input, name), 'not-a-valid-image');
  }
  const errLines: string[] = [];
  vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => { errLines.push(parts.join(' ')); });

  const result = await writeMethodMarginMarks(options);
  expect(result.photos).toBe(5);
  const json = JSON.parse(await readFile(options.out, 'utf8'));
  expect(json.photos.map((row: { source: string }) => row.source)).toEqual([
    'caption.png', 'extra.dng', 'extra.heic', 'extra.heif', 'extra.jpe',
  ]);
  expect(errLines).toHaveLength(5);
  expect(errLines[0]).toMatch(/^\[1\/5\] margin-marks "caption\.png" \(1 mark\(s\)\)$/u);
  expect(errLines[4]).toMatch(/^\[5\/5\] margin-marks "extra\.jpe" \(/u);
});
