import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { safeName, fold, snapshot, unchanged, localPath } from '../graphicsIntake/paths';
import { exactKeys } from '../graphicsPack/contract';
import { inspectSource, decodeSource } from '../graphicsPack/decode';
import { planFit, render, checkPixels } from '../graphicsPack/render';
import { writeExclusive } from '../graphicsPack/files';
import { inventory } from '../studioProof/io';
import { parseJson } from '../studioProof/contract';
import { demand, digest, sha256, literal, json, parseJob, parseRow } from '../productFeatures/contract';
import { contract, type Contract, type Context, type Item, type LiteralRow } from './contract';
import { fresh, implementation, read } from './io';
import { html, overlay } from './html';
export const LIMITS = { csv: 65536, draft: 1048576, photo: 32 * 1024 ** 2, font: 8 * 1024 ** 2, originals: 256 * 1024 ** 2, previews: 32 * 1024 ** 2, html: 64 * 1024 ** 2 } as const;
export interface Request { photos: string; rows: string; font: string; fontLicense: string; designer: string }
export interface Manifest {
  version: 1; kind: 'feature-annotation-proof'; edition: string; implementation: string; request: Request;
  csv: { bytes: number; sha256: string }; font: { bytes: number; sha256: string }; items: Item[];
}
const api: Contract = contract(literal);
const utf8 = (b: Buffer) => new TextDecoder('utf-8', { fatal: true }).decode(b);
function request(value: unknown): Request {
  exactKeys(value, ['photos', 'rows', 'font', 'fontLicense', 'designer']);
  for (const k of ['photos', 'rows', 'font'] as const) demand(typeof value[k] === 'string' && localPath(value[k]) === value[k], 'canonical absolute input path required');
  api.text(value.fontLicense, 1000); api.text(value.designer, 120);
  demand((value.fontLicense as string).trim() && (value.designer as string).trim(), 'supplied font licence and designer required');
  return value as unknown as Request;
}
export async function csvRows(bytes: Buffer): Promise<LiteralRow[]> {
  demand(bytes.length > 0 && bytes.length <= LIMITS.csv, 'CSV byte cap');
  const path = '../dataMerge/core.mjs';
  const csv = await import(path) as { parseCsv(bytes: Buffer): string[][] };
  const [header, ...rows] = csv.parseCsv(bytes);
  demand(header?.length === 5 && header.join(',') === 'id,photo,title,feature1,feature2' && rows.length >= 1 && rows.length <= 8, 'exact five CSV headers and 1–8 rows required');
  const ids = new Set<string>(), photos = new Set<string>();
  return rows.map(c => {
    demand(c.length === 5, 'exact five CSV cells required');
    const [id, photo, title, f1, f2] = c as [string, string, string, string, string];
    demand(/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/u.test(id) && !ids.has(fold(id)), 'unsafe or duplicate row ID'); ids.add(fold(id));
    safeName(photo); demand(/\.(png|jpe?g)$/iu.test(photo) && !photos.has(fold(photo)), 'unsupported or duplicate photo'); photos.add(fold(photo));
    api.text(title, 100, true); api.text(f1, 48, true); api.text(f2, 48, true); demand(f1 !== f2, 'distinct feature labels required');
    return { id, photo, title, labels: [f1, f2] };
  });
}
async function build(req: Request, edition: string, check: () => void) {
  request(req); check();
  const photoState = await snapshot(req.photos), csv = await read(req.rows, LIMITS.csv), font = await read(req.font, LIMITS.font);
  demand(photoState.entries.length <= 4096 && photoState.entries.every(e => !e.directory && e.size <= LIMITS.photo), 'flat photo directory and file cap required');
  const fontModule = '../dataMerge/font.mjs';
  const fontApi = await import(fontModule) as { inspectFont(bytes: Buffer): { coverage(text: string): unknown } };
  const fontInfo = fontApi.inspectFont(font);
  const rows = await csvRows(csv), items: Item[] = [], images: Buffer[] = []; let originals = 0, previews = 0;
  const identity = await implementation();
  for (const row of rows) {
    for (const text of [row.title, ...row.labels]) fontInfo.coverage(text);
    check(); demand(photoState.entries.some(e => e.name === row.photo), 'selected photo missing');
    const bytes = await read(join(req.photos, row.photo), LIMITS.photo); originals += bytes.length;
    demand(originals <= LIMITS.originals, 'aggregate original byte cap');
    const info = inspectSource(bytes); demand(info.width * info.height <= 16000000, 'source pixel cap');
    demand(info.format === (/\.png$/iu.test(row.photo) ? 'png' : 'jpeg'), 'source extension does not match format');
    const source = await decodeSource(bytes);
    for (let p = 3; p < source.data.length; p += 4) demand(source.data[p] === 255, 'transparent photo requires approved opaque source');
    const side = Math.floor(Math.min(960, Math.max(info.width, info.height) * .5));
    const target = { id: 'annotation', width: side, height: side, background: 'white' as const };
    const plan = planFit(source, target), pixels = render(source, plan);
    const encoded = Buffer.from(encodeRgba8Png({ width: side, height: side, data: pixels }));
    checkPixels(encoded, pixels, source, target, plan); previews += encoded.length; demand(previews <= LIMITS.previews, 'aggregate preview byte cap');
    const tr = plan.transform;
    items.push({ ...row, sourceSha256: sha256(bytes), sourceBytes: bytes.length, ...info, side, previewSha256: sha256(encoded), previewBytes: encoded.length,
      placement: { scale: tr.scale, translateX: tr.translateX, translateY: tr.translateY, ...tr.placedBox } });
    images.push(encoded);
  }
  const manifest: Manifest = { version: 1, kind: 'feature-annotation-proof', edition, implementation: identity, request: req,
    csv: { bytes: csv.length, sha256: sha256(csv) }, font: { bytes: font.length, sha256: sha256(font) }, items };
  const fence = async () => {
    await unchanged(req.photos, photoState);
    demand(sha256(await read(req.rows, LIMITS.csv)) === manifest.csv.sha256 && sha256(await read(req.font, LIMITS.font)) === manifest.font.sha256, 'CSV or font changed');
    for (const i of items) demand(sha256(await read(join(req.photos, i.photo), LIMITS.photo)) === i.sourceSha256, 'source changed');
    demand(await implementation() === identity, 'implementation changed; re-prepare'); check();
  };
  await fence(); return { manifest, images, fence };
}
export function context(m: Manifest): Context { return { edition: m.edition, manifestDigest: digest(m), designer: m.request.designer, license: m.request.fontLicense, items: m.items }; }
const proofNames = (m: Manifest) => ['manifest.json', 'index.html', ...m.items.map(i => i.id + '.png')];
async function verifyContents(root: string, completed: boolean, check: () => void) {
  const before = await snapshot(root), raw = parseJson(utf8(await read(join(root, 'manifest.json'), LIMITS.draft)));
  exactKeys(raw, ['version', 'kind', 'edition', 'implementation', 'request', 'csv', 'font', 'items']);
  demand(raw.version === 1 && raw.kind === 'feature-annotation-proof' && typeof raw.edition === 'string' && /^[a-f0-9]{64}$/u.test(raw.edition), 'invalid proof schema');
  demand(raw.implementation === await implementation(), 'implementation changed; re-prepare');
  const built = await build(request(raw.request), raw.edition, check), m = built.manifest;
  demand(json(raw) === json(m), 'source, preview, dimensions, placement or manifest binding changed');
  await inventory(root, [...proofNames(m), ...(completed ? ['COMPLETE.json'] : [])]);
  demand((await read(join(root, 'manifest.json'), LIMITS.draft)).equals(Buffer.from(json(m))), 'noncanonical manifest');
  for (const [n, i] of m.items.entries()) demand((await read(join(root, i.id + '.png'), LIMITS.previews)).equals(built.images[n]!), 'preview bytes changed');
  const page = html(context(m), built.images);
  demand((await read(join(root, 'index.html'), LIMITS.html)).equals(Buffer.from(page)), 'authoring HTML changed');
  const complete = { version: 1, kind: 'feature-annotation-proof-complete', edition: m.edition, manifestDigest: digest(m), htmlSha256: sha256(page) };
  if (completed) demand(json(parseJson(utf8(await read(join(root, 'COMPLETE.json'), LIMITS.draft)))) === json(complete), 'incomplete or mismatched proof');
  await built.fence(); await unchanged(root, before); return { ...built, page, complete, before };
}
export async function prepare(input: Request, out: string, check = () => {}) {
  const started = performance.now();
  const req = { ...input, photos: localPath(input.photos), rows: localPath(input.rows), font: localPath(input.font) };
  const built = await build(req, randomBytes(32).toString('hex'), check);
  const folder = await fresh(out, [req.photos], [req.rows, req.font]);
  const m = built.manifest, page = html(context(m), built.images);
  for (const [n, i] of m.items.entries()) { check(); await writeExclusive(folder, i.id + '.png', built.images[n]!); }
  await writeExclusive(folder, 'manifest.json', json(m)); await writeExclusive(folder, 'index.html', page);
  await built.fence(); const verified = await verifyContents(folder.path, false, check); check();
  await writeExclusive(folder, 'COMPLETE.json', json(verified.complete));
  return { proof: folder.path, fileUrl: pathToFileURL(join(folder.path, 'index.html')).href, edition: m.edition, products: m.items.length,
    elapsedMs: Math.round(performance.now() - started), notice: 'Open the file offline. Save Draft downloads unfinished work; Load Draft explicitly restores it. Finish Marking requires every confirmation. Check browser downloads for persistence.' };
}
export async function verify(proof: string, check = () => {}) {
  const root = localPath(proof), v = await verifyContents(root, true, check);
  return { proof: root, edition: v.manifest.edition, manifestDigest: digest(v.manifest), products: v.manifest.items.length };
}
export async function collect(proof: string, draftPath: string, out: string, check = () => {}) {
  const started = performance.now(), root = localPath(proof), input = localPath(draftPath);
  const v = await verifyContents(root, true, check), m = v.manifest, ctx = context(m);
  const draftBytes = await read(input, LIMITS.draft), draft = api.parse(parseJson(utf8(draftBytes)), ctx, true);
  const rows = draft.rows.map((r, n) => parseRow({ id: r.id, photo: m.items[n]!.photo, sha256: r.sourceSha256, title: r.title,
    approved: true, features: r.features.map(f => ({ label: f.label, verified: true, anchor: f.anchor, region: f.region })),
    ...api.layoutFields(r) }, m.items[n]!.width, m.items[n]!.height));
  const job = parseJob({ version: 1, photoRoot: m.request.photos,
    font: { path: m.request.font, sha256: m.font.sha256, licensed: true, license: m.request.fontLicense },
    designer: { name: m.request.designer, attestation: 'literal-visible-features-only', approved: true }, typography: 'editorial-v1', rows });
  const page = overlay(ctx, draft, v.images), receipt = {
    version: 1, kind: 'feature-annotation-handoff', edition: m.edition, manifestDigest: digest(m), draftSha256: sha256(draftBytes), implementation: m.implementation,
    products: rows.length, designer: m.request.designer, geometry: rows.map(r => ({ id: r.id, sourceSha256: r.sha256, features: r.features,
      ...(r.heroFrame ? { heroFrame: r.heroFrame } : {}), ...(r.heroKeepClear ? { heroKeepClear: r.heroKeepClear } : {}) })),
    authority: 'Designer fact assertions only. Operator-editable data; no authentication or proof of physical inspection. No producer output selection, approval or customer decision.',
  };
  const files = [{ name: 'job.json', bytes: Buffer.from(json(job)) }, { name: 'overlay.html', bytes: Buffer.from(page) },
    { name: 'annotation-receipt.json', bytes: Buffer.from(json(receipt)) }];
  const folder = await fresh(out, [m.request.photos, root], [m.request.rows, m.request.font, input]);
  for (const f of files) { check(); await writeExclusive(folder, f.name, f.bytes); }
  await v.fence(); await unchanged(root, v.before);
  demand((await read(input, LIMITS.draft)).equals(draftBytes), 'draft changed during collection');
  await inventory(folder.path, files.map(f => f.name));
  for (const f of files) demand((await read(join(folder.path, f.name), LIMITS.html)).equals(f.bytes), 'handoff output changed');
  check(); await writeExclusive(folder, 'COMPLETE.json', json({ version: 1, kind: 'feature-annotation-handoff-complete', edition: m.edition,
    files: files.map(f => ({ name: f.name, bytes: f.bytes.length, sha256: sha256(f.bytes) })) }));
  return { handoff: folder.path, job: join(folder.path, 'job.json'), products: rows.length, elapsedMs: Math.round(performance.now() - started),
    notice: 'Private authoring handoff only. Inspect overlay.html, then run ordinary studio:features prepare and its separate output review.' };
}
