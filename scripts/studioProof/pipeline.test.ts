import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyFile, link, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256 } from '../graphicsPack/contract';
import { crc32 } from '../graphicsPack/decode';
import { itemId, json, originalName, parseDecisions, parseJson, previewName, PROOF_LIMITS, type Decisions, type Proof } from './contract';
import { collect, prepare, verify } from './pipeline';
import { main, USAGE } from './main';

let root: string, input: string, proofRoot: string;
const pixels = new Uint8Array(24 * 16 * 4).fill(255);
for (let i = 0; i < pixels.length; i += 4) { pixels[i] = (i * 13) % 256; pixels[i + 1] = (i * 7) % 256; pixels[i + 3] = i % 7 ? 255 : 5; }
const png = encodeRgba8Png({ width: 24, height: 16, data: pixels });
beforeEach(async () => {
  root = await mkdtemp(join(await realpath(process.env.STUDIO_PROOF_TEST_ROOT ?? tmpdir()), 'proof-test-'));
  input = join(root, 'originals'); proofRoot = join(root, 'proof'); await mkdir(input);
  await writeFile(join(input, 'one.png'), png);
  await writeFile(join(input, 'two.jpg'), jpeg.encode({ width: 24, height: 16, data: Buffer.from(pixels) }, 90).data);
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
function decisions(proof: Proof): Decisions {
  return { schemaVersion: 1, kind: 'studio-decisions', edition: proof.edition,
    items: proof.items.map((item, index) => ({ id: item.id, previewSha256: item.previewSha256,
      decision: index === 0 ? 'approve' : 'undecided', note: index ? '' : '=literal <script>alert("note")</script> café\n10%' })) };
}
async function returned(proof: Proof): Promise<string> {
  const path = join(root, 'return.json'); await writeFile(path, json(decisions(proof))); return path;
}

describe('local client proof identity and inventory', () => {
  it('prepares only HTML/previews and collects exact PNG originals with literal notes', async () => {
    const proof = await prepare(input, proofRoot), before = sha256(await readFile(join(input, 'one.png')));
    expect(await readdir(join(proofRoot, 'client'))).toEqual(['index.html', 'previews']);
    const html = await readFile(join(proofRoot, 'client', 'index.html'), 'utf8');
    expect(html).not.toContain(input); expect(html).not.toContain(proof.items[0]!.sourceSha256);
    expect(html).not.toContain(Buffer.from(png).toString('base64'));
    expect(proof.items.every(item => item.previewWidth < item.width && item.previewHeight < item.height)).toBe(true);
    const out = join(root, 'collected');
    await collect(proofRoot, await returned(proof), input, out);
    await verify(proofRoot, input, out);
    expect(await readdir(join(out, 'approved'))).toEqual([originalName(proof.items[0]!)]);
    expect(await readFile(join(out, 'approved', originalName(proof.items[0]!)))).toEqual(Buffer.from(png));
    expect(sha256(await readFile(join(input, 'one.png')))).toBe(before);
    const report = JSON.parse(await readFile(join(out, 'operator-report.json'), 'utf8'));
    expect(report.items[0].note).toBe(decisions(proof).items[0]!.note);
    expect(report.counts).toEqual({ approve: 1, undecided: 1, revise: 0, reject: 0 });
  });
  it('binds duplicate-content filenames separately and escapes hostile labels', async () => {
    const hostile = '“café” <img onerror=alert(1)>.png';
    await copyFile(join(input, 'one.png'), join(input, hostile));
    const proof = await prepare(input, proofRoot);
    expect(new Set(proof.items.map(item => item.id)).size).toBe(3);
    expect(new Set(proof.items.map(item => item.sourceSha256)).size).toBe(2);
    const html = await readFile(join(proofRoot, 'client', 'index.html'), 'utf8');
    expect(html).not.toContain('<img onerror'); expect(html).toContain('\\u003cimg onerror');
    const result = decisions(proof); result.items.forEach(item => { item.decision = 'reject'; });
    result.items.find(item => item.id === proof.items.find(item => item.name === hostile)!.id)!.decision = 'approve';
    const path = join(root, 'return.json'); await writeFile(path, json(result));
    await collect(proofRoot, path, input, join(root, 'collected'));
    expect(await readdir(join(root, 'collected', 'approved'))).toHaveLength(1);
  });
  it('accepts reordered return rows and copied source folder ordering with exact JPEG bytes', async () => {
    const proof = await prepare(input, proofRoot), copy = join(root, 'reordered'); await mkdir(copy);
    for (const item of [...proof.items].reverse()) await copyFile(join(input, item.name), join(copy, item.name));
    const result = decisions(proof);
    result.items.forEach(item => { item.decision = proof.items.find(source => source.id === item.id)!.format === 'jpeg' ? 'approve' : 'revise'; });
    result.items.reverse();
    const path = join(root, 'return.json'); await writeFile(path, json(result));
    await collect(proofRoot, path, copy, join(root, 'collected'));
    const item = proof.items.find(row => row.format === 'jpeg')!;
    expect(await readFile(join(root, 'collected', 'approved', originalName(item)))).toEqual(await readFile(join(input, item.name)));
    await verify(proofRoot, copy, join(root, 'collected'));
  });
  it('rejects stale editions even when sources are identical', async () => {
    const proof = await prepare(input, proofRoot), other = await prepare(input, join(root, 'second'));
    expect(proof.edition).not.toBe(other.edition);
    await expect(collect(join(root, 'second'), await returned(proof), input, join(root, 'collected'))).rejects.toThrow('edition');
    await expect(readdir(join(root, 'collected'))).rejects.toThrow();
  });
  it('refuses absent, unknown, repeated items and wrong preview hashes without inferred approval', async () => {
    const proof = await prepare(input, proofRoot);
    const changes = [
      (v: Decisions) => { v.items.pop(); },
      (v: Decisions) => { v.items[1] = { ...v.items[0]! }; },
      (v: Decisions) => { v.items[0]!.id = 'unknown'; },
      (v: Decisions) => { v.items[0]!.previewSha256 = '0'.repeat(64); },
      (v: Decisions) => { v.items[0]!.note = 'x'.repeat(2001); },
      (v: Decisions) => { v.items[0]!.note = '\u0000'; },
    ];
    for (const change of changes) { const result = decisions(proof); change(result); expect(() => parseDecisions(result, proof)).toThrow(); }
    const explicit = decisions(proof); explicit.items.forEach(item => { item.decision = 'undecided'; });
    const path = join(root, 'pending.json'); await writeFile(path, json(explicit));
    await collect(proofRoot, path, input, join(root, 'collected'));
    expect(await readdir(join(root, 'collected', 'approved'))).toEqual([]);
    await verify(proofRoot, input, join(root, 'collected'));
  });
  it('roundtrips the full permitted UTF-8 note budget within the import cap', async () => {
    const prepared = await prepare(input, proofRoot), source = prepared.items[0]!;
    const proof: Proof = { ...prepared, items: Array.from({ length: 200 }, (_, index) => {
      const name = `copy-${index}.png`;
      return { ...source, name, id: itemId(name, source.sourceSha256) };
    }) };
    const result = decisions(proof);
    result.items.forEach(item => { item.note = '界'.repeat(2000); });
    const text = json(result);
    expect(Buffer.byteLength(text)).toBeGreaterThan(1_048_576);
    expect(Buffer.byteLength(text)).toBeLessThan(PROOF_LIMITS.jsonBytes);
    expect(parseDecisions(parseJson(text), proof)).toEqual(result);
  });
  it('refuses duplicate JSON keys including escaped spellings and bounded hostile nesting', () => {
    expect(() => parseJson('{"a":1,"\\u0061":2}')).toThrow('duplicate-json-key');
    expect(() => parseJson('{"items":[{"decision":"approve","decision":"reject"}]}')).toThrow('duplicate-json-key');
    expect(() => parseJson('['.repeat(9) + '0' + ']'.repeat(9))).toThrow('depth');
    expect(() => parseJson('{}\\n')).toThrow();
    expect(parseJson('{"note":"</script><script>bad()</script>"}')).toEqual({ note: '</script><script>bad()</script>' });
  });
  it.each(['removed', 'extra', 'changed', 'renamed'])('refuses %s source sets', async change => {
    const proof = await prepare(input, proofRoot), path = await returned(proof);
    if (change === 'removed') await rm(join(input, 'one.png'));
    if (change === 'extra') await copyFile(join(input, 'one.png'), join(input, 'extra.png'));
    if (change === 'changed') { const bytes = Buffer.from(png); bytes[bytes.length - 1] ^= 1; await writeFile(join(input, 'one.png'), bytes); }
    if (change === 'renamed') await rename(join(input, 'one.png'), join(input, 'ONE.png'));
    await expect(collect(proofRoot, path, input, join(root, 'collected'))).rejects.toThrow(/source-/u);
  });
  it.each(['preview', 'html', 'private', 'extra', 'missing-complete'])('refuses %s proof tampering', async change => {
    const proof = await prepare(input, proofRoot);
    if (change === 'preview') await writeFile(join(proofRoot, 'client', 'previews', previewName(proof.items[0]!)), 'altered');
    if (change === 'html') await writeFile(join(proofRoot, 'client', 'index.html'), '<h1>different</h1>');
    if (change === 'private') await writeFile(join(proofRoot, 'private-records.json'), json({ ...proof, edition: '0'.repeat(64) }));
    if (change === 'extra') await writeFile(join(proofRoot, 'client', 'private.txt'), input);
    if (change === 'missing-complete') await rm(join(proofRoot, 'COMPLETE.json'));
    await expect(verify(proofRoot, input)).rejects.toThrow();
  });
  it('refuses collection changes and inclusion of nonapproved originals', async () => {
    const proof = await prepare(input, proofRoot), out = join(root, 'collected');
    await collect(proofRoot, await returned(proof), input, out);
    const approvedPath = join(out, 'approved', originalName(proof.items[0]!));
    const changed = Buffer.from(png); changed[50] ^= 1;
    await writeFile(approvedPath, changed);
    await expect(verify(proofRoot, input, out)).rejects.toThrow('approved-original');
    await writeFile(approvedPath, png);
    const extra = join(out, 'approved', originalName(proof.items[1]!));
    await copyFile(join(input, 'two.jpg'), extra);
    await expect(verify(proofRoot, input, out)).rejects.toThrow('unexpected-output');
  });
  it('rejects links, NFKC name collisions, nested roots and existing output directories', async () => {
    await symlink(join(input, 'one.png'), join(input, 'alias.png'));
    await expect(prepare(input, proofRoot)).rejects.toThrow('link'); await rm(join(input, 'alias.png'));
    await link(join(input, 'one.png'), join(input, 'alias.png'));
    await expect(prepare(input, proofRoot)).rejects.toThrow('link'); await rm(join(input, 'alias.png'));
    await copyFile(join(input, 'one.png'), join(input, '①.png')); await copyFile(join(input, 'one.png'), join(input, '1.png'));
    await expect(prepare(input, proofRoot)).rejects.toThrow('unicode');
    await rm(join(input, '①.png')); await rm(join(input, '1.png'));
    await expect(prepare(input, join(input, 'output'))).rejects.toThrow('outside-source');
    await prepare(input, proofRoot);
    await expect(prepare(input, proofRoot)).rejects.toThrow('exists');
    await symlink(input, join(root, 'linked'));
    await expect(prepare(join(root, 'linked'), join(root, 'new'))).rejects.toThrow('symlink');
  });
  it('holds unsupported colour metadata before creating output', async () => {
    const chunk = Buffer.alloc(16); chunk.writeUInt32BE(4); chunk.write('gAMA', 4); chunk.writeUInt32BE(45455, 8);
    chunk.writeUInt32BE(crc32(chunk.subarray(4, 12)), 12);
    await writeFile(join(input, 'one.png'), Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]));
    await expect(prepare(input, proofRoot)).rejects.toThrow('colour-orientation');
    await expect(readdir(proofRoot)).rejects.toThrow();
  });
  it('offers precise CLI help and rejects ambiguous options', async () => {
    const lines: string[] = [];
    expect(await main(['--help'], line => lines.push(line))).toBe(0); expect(lines).toEqual([USAGE]);
    for (const args of [[], ['prepare'], ['prepare', '--input', input, '--out', proofRoot, '--out', 'other'],
      ['prepare', '--input', input, '--out', proofRoot, '--publish', 'yes']]) expect(await main(args, () => undefined)).toBe(1);
  });
});
