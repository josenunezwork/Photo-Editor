import { cellKey, reuseSummary, type RenderRecord } from './renderIdentity';
import { producerIdentity, stopped } from './producerRuntime';
import { openPrevious, type ReuseOptions } from './reuseRelease';
import { join } from 'node:path';
import { localPath } from '../../graphicsIntake/paths';
import { CAPS, CHANNELS, TARGETS, SIZES, boxes, channelPath, digest, hash, json, parsePlan, rect, release, request, requireThat, sha256, status,
  type ChannelEvidence, type Plan, type Request, type SourceRow } from './contract';
import { captureCatalog, assertCatalog } from './catalog';
import { child, complete, fresh, read, writeExclusive, writePublic } from './io';
import { completion, proof, seal } from './proof';
import { checkArtifact, type ArtifactCapsule } from './artifacts';
import { producers } from './producers';
import { checked, type CheckedPlan } from './verified';
import { createZip } from './archive';
import type { EditionRelease, Promotion } from '../types';
import type { OutputFolder } from '../../graphicsPack/files';

const promotion = (row: SourceRow): Promotion => ({ row: row.row, id: row.id, sku: row.sku, product: row.product, price: row.price, photoSha256: row.photoSha256, cardSha256: row.cardSha256 });
function heldReason(error: Error): string {
  const message = error.message.replace(/[\x00-\x1f\x7f]/gu, ' ').slice(0, 480).trim();
  return message || 'content-does-not-fit-target';
}
function refresh(row: EditionRelease['rows'][number]): void {
  row.status = status(row.cells); row.reasons = row.cells.flatMap(c => c.status === 'held' ? [`${c.target}: ${c.reason}`] : []);
}

export async function prepare(input: Request, destination: string, reuse?: ReuseOptions): Promise<CheckedPlan> {
  const start = performance.now(), timings: Record<string, number> = {};
  const req = request(input); stopped();
  const captured = await captureCatalog(req); timings.currentAuditMs = performance.now() - start;
  let since = performance.now();
  const previous = reuse ? await openPrevious(reuse, req.catalog, destination) : undefined;
  timings.previousAuditMs = performance.now() - since; stopped();
  requireThat(req.allowHeld || captured.source.rows.every(r => !r.upstreamReasons.length), 'held-cells-require-allow-held');
  const { layouts, sheets } = await producers(), context = { brand: { ...req.brand }, font: Buffer.from(captured.font) };
  const root = await fresh(destination, [req.catalog, ...(reuse ? [localPath(reuse.release)] : [])]), privateRoot = await child(root, 'private'), publicRoot = await child(root, 'public');
  const folders = new Map<string, OutputFolder>([['', publicRoot]]);
  const rows: Plan['rows'] = captured.source.rows.map(r => {
    const reason = r.upstreamReasons.join('; '); requireThat(reason.length <= 1024, 'upstream-reason-byte-cap');
    return { row: r.row, id: r.id, sku: r.sku, product: r.product, price: r.price, status: reason ? 'held' : 'included', reasons: [],
      cells: TARGETS.map(target => reason ? { target, status: 'held', reason } : { target, status: 'ready' }) };
  });
  let plan: Plan = { version: 1, request: req, sourceSha256: digest(captured.source), rows, files: [], pages: [] };
  let totalBytes = 0, adjacentPngDecodes = 0, adjacentPngProofReuses = 0;
  async function stage(file: Plan['files'][number], bytes: Buffer, pages: number, capsule?: ArtifactCapsule): Promise<void> {
    stopped(); totalBytes += bytes.length; requireThat(totalBytes <= CAPS.publicBytes, 'public-byte-cap');
    if (capsule) { capsule.verify(bytes, file); adjacentPngProofReuses++; } else checkArtifact(bytes, file, pages);
    if (file.kind === 'channel' && !folders.has(file.channel!)) folders.set(file.channel!, await child(publicRoot, file.channel!));
    await writePublic(folders, file.path, bytes); plan.files.push(file);
  }
  since = performance.now();
  const session = await layouts.openLayouts(context);
  timings.rendererStartupMs = performance.now() - since;
  const producer = session.planCell ? producerIdentity(session.identity, captured.font) : undefined;
  const render: RenderRecord | undefined = producer ? { version: 1, producer: producer.producer, unavailable: producer.unavailable,
    previous: previous?.evidence ?? null, cells: rows.flatMap(r => CHANNELS.map(channel => ({ row: r.row, id: r.id, channel,
      input: null, key: null, outcome: 'held' as const, reason: 'current-held' as const, previousSha256: null }))) } : undefined;
  if (render) plan = { ...plan, version: 2, render };
  timings.preflightMs = 0; timings.renderMs = 0; timings.reuseMs = 0; timings.stageMs = 0;
  try {
    for (let i = 0; i < rows.length; i++) {
      stopped(); const row = rows[i]!, selected = captured.source.rows[i]!;
      if (selected.upstreamReasons.length) continue;
      const photo = await captured.photo(selected);
      for (let c = 0; c < CHANNELS.length; c++) {
        const channel = CHANNELS[c]!, size = SIZES[channel];
        let capsule: ArtifactCapsule | undefined;
        try {
          since = performance.now();
          const planned = session.planCell ? await session.planCell(channel, promotion(selected), photo) : undefined;
          capsule = planned?.capsule;
          timings.preflightMs += performance.now() - since;
          const input = planned?.input;
          const selection = input && previous ? previous.find(input, producer?.producer ?? null)
            : { reason: producer?.producer ? 'cold' as const : 'current-producer-unqualified' as const };
          const record = render?.cells[i * 3 + c];
          if (record && input && producer?.producer) { record.input = input; record.key = cellKey(producer.producer, input); }
          requireThat(!selection.file || (planned && capsule), 'reuse-capsule-required');
          since = performance.now();
          stopped();
          const prior = selection.file && planned && capsule ? await previous!.bytes(selection.file, capsule) : undefined;
          if (prior) adjacentPngDecodes++;
          const rendered = selection.file && planned && prior ? await planned.reuse(prior, selection.file, selection.file)
              : planned ? await planned.render() : await session.render(channel, promotion(selected), photo);
          if (prior) adjacentPngProofReuses++;
          timings[selection.file ? 'reuseMs' : 'renderMs']! += performance.now() - since;
          if (record) { record.outcome = selection.file ? 'reused' : 'rendered'; record.reason = selection.reason;
            record.previousSha256 = selection.file?.sha256 ?? null; }
          requireThat(Buffer.isBuffer(rendered.bytes) && rendered.bytes.length <= CAPS.png && rendered.width === size.width && rendered.height === size.height, 'invalid-channel-render');
          const file: ChannelEvidence = { path: channelPath(channel, row.id), sha256: sha256(rendered.bytes), bytes: rendered.bytes.length, kind: 'channel', channel, rowId: row.id,
            photoBox: rect(rendered.photoBox, size.width, size.height), textBoxes: boxes(rendered.textBoxes, size.width, size.height) };
          since = performance.now(); await stage(file, rendered.bytes, 0, prior ? capsule : undefined); timings.stageMs += performance.now() - since;
        } catch (error) {
          if (!(error instanceof layouts.LayoutHold)) throw error;
          row.cells[c] = { target: channel, status: 'held', reason: heldReason(error) };
          const record = render?.cells[i * 3 + c]; if (record) { record.outcome = 'held'; record.reason = 'current-held'; record.previousSha256 = null; }
        } finally { capsule?.close(); }
      }
    }
  } finally { await session.close(); }
  since = performance.now();
  let eligible = captured.source.rows.filter(r => !r.upstreamReasons.length), triedRows = 0;
  while (eligible.length) {
    stopped();
    triedRows += eligible.length; requireThat(triedRows <= CAPS.sheetTriedRows, 'sheet-retry-work-cap');
    try {
      const sheet = await sheets.buildLineSheet(context, eligible.map(promotion), async p => {
        const selected = eligible.find(r => r.id === p.id);
        requireThat(selected && Object.entries(promotion(selected)).every(([key, value]) => p[key as keyof Promotion] === value), 'unselected-sheet-photo-refused');
        return captured.photo(selected);
      });
      requireThat(Buffer.isBuffer(sheet.bytes) && sheet.bytes.length <= CAPS.pdf, 'sheet-byte-cap');
      const expectedPages = Array.from({ length: Math.ceil(eligible.length / 6) }, (_, i) => ({ page: i + 1, rowIds: eligible.slice(i * 6, i * 6 + 6).map(r => r.id) }));
      requireThat(Array.isArray(sheet.pages) && sheet.pages.length === expectedPages.length
        && sheet.pages.every((page, i) => page.page === expectedPages[i]!.page && Array.isArray(page.rowIds)
          && page.rowIds.length === expectedPages[i]!.rowIds.length
          && page.rowIds.every((id, j) => id === expectedPages[i]!.rowIds[j])), 'sheet-row-order-mismatch'); plan.pages = expectedPages;
      await stage({ path: 'buyer-line-sheet.pdf', sha256: sha256(sheet.bytes), bytes: sheet.bytes.length, kind: 'line-sheet' }, sheet.bytes, expectedPages.length);
      break;
    } catch (error) {
      if (!(error instanceof sheets.SheetHold)) throw error;
      requireThat(Array.isArray(error.rowIds) && error.rowIds.length > 0 && error.rowIds.length <= eligible.length
        && new Set(error.rowIds).size === error.rowIds.length && error.rowIds.every(id => eligible.some(r => r.id === id)), 'invalid-sheet-hold-row-set');
      for (const id of error.rowIds) rows.find(r => r.id === id)!.cells[3] = { target: 'line-sheet', status: 'held', reason: heldReason(error) };
      eligible = eligible.filter(r => !error.rowIds.includes(r.id));
    }
  }
  timings.sheetMs = performance.now() - since; since = performance.now();
  rows.forEach(refresh);
  const validated = parsePlan(plan, captured.source);
  for (const [name, value] of [['source.json', captured.source], ['plan.json', validated], ['approval.json', seal(validated, captured.source)]] as const) {
    requireThat(Buffer.byteLength(json(value)) <= CAPS.json, 'private-json-byte-cap'); await writeExclusive(privateRoot, name, json(value));
  }
  await writeExclusive(root, 'proof.html', proof(validated, captured.source));
  const check = await checked(root.path, 'plan', undefined, false);
  await captured.unchanged(); await previous?.unchanged(); await producer?.unchanged(); stopped(); await check.unchanged();
  const completedPlan = await complete(root, completion(check.approval), async () => {
    await check.unchangedAfterCompletion();
    const completed = await checked(root.path, 'plan', check.approval);
    await captured.unchanged(); await previous?.unchanged(); await producer?.unchanged(); stopped(); await completed.unchanged();
    return completed;
  });
  timings.finalAuditMs = performance.now() - since;
  timings.totalMs = performance.now() - start + (producer?.identityMs ?? 0);
  completedPlan.preparation = { timings, identityMs: producer?.identityMs ?? 0, ...(render ? { reuse: reuseSummary(render) } : {}),
    counters: { ...session.counters?.(), adjacentPngDecodes, adjacentPngProofReuses } };
  return completedPlan;
}

export async function publish(planDirectory: string, approval: string, destination: string): Promise<EditionRelease> {
  stopped(); hash(approval);
  const sourceRoot = localPath(planDirectory), reviewed = await checked(sourceRoot, 'plan', approval);
  const unchangedCatalog = await assertCatalog(reviewed.plan.request, reviewed.source);
  const root = await fresh(destination, [sourceRoot, reviewed.source.catalog]);
  const privateRoot = await child(root, 'private'), publicRoot = await child(root, 'public');
  const folders = new Map<string, OutputFolder>([['', publicRoot]]);
  for (const channel of CHANNELS) if (reviewed.plan.files.some(f => f.channel === channel)) folders.set(channel, await child(publicRoot, channel));
  for (const file of reviewed.plan.files) {
    stopped();
    const bytes = await read(join(sourceRoot, 'public', file.path), file.kind === 'channel' ? CAPS.png : CAPS.pdf);
    checkArtifact(bytes, file, reviewed.plan.pages.length); await writePublic(folders, file.path, bytes);
  }
  for (const name of ['source.json', 'plan.json', 'approval.json']) await writeExclusive(privateRoot, name, await read(join(sourceRoot, 'private', name), CAPS.json));
  await writeExclusive(root, 'proof.html', await read(join(sourceRoot, 'proof.html'), CAPS.json));
  const result = release(reviewed.plan, reviewed.source, approval);
  await writeExclusive(root, 'manifest.json', json(result));
  const zip = await createZip(root, result.files);
  const final = await checked(root.path, 'release', approval, false);
  await unchangedCatalog(); await reviewed.unchanged(); await final.unchanged();
  return complete(root, { version: 1, kind: 'campaign-release', approval, zip }, async () => {
    await final.unchangedAfterCompletion();
    const completed = await checked(root.path, 'release', approval);
    await unchangedCatalog(); await reviewed.unchanged(); stopped(); await completed.unchanged();
    return result;
  });
}
