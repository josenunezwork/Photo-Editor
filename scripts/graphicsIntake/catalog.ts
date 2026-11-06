import { join } from 'node:path';
import { isRecord } from '@/lib/guards';
import { CAPS, json, requireThat, safeSku, type FileRecord, type Plan } from '../catalogCards/contract';
import { assertBytes, read } from '../catalogCards/io';
import { report, seal } from '../catalogCards/proof';
import { verify } from '../catalogCards/workflow';
import { exactKeys, LIMITS, sha256 } from '../graphicsPack/contract';
import { catalogSummary } from './copy';
import { fold, safeName, snapshot, unchanged, type Snapshot } from './paths';

// This is the fixed catalog run layout, not a caller-selected receipt or recursive walk.
const DIRECTORIES = ['', 'deliverables', 'evidence', 'evidence/batch', 'evidence/photos', 'evidence/previews'];
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);

async function capture(root: string): Promise<Map<string, Snapshot>> {
  const states = new Map<string, Snapshot>();
  let bytes = 0;
  for (const directory of DIRECTORIES) {
    const state = await snapshot(join(root, directory));
    requireThat(state.entries.length <= CAPS.entries, 'catalog-entry-limit');
    for (const entry of state.entries) {
      requireThat(!entry.directory || DIRECTORIES.includes(directory ? `${directory}/${entry.name}` : entry.name), 'catalog-unexpected-directory');
      if (!entry.directory) {
        requireThat(entry.size <= CAPS.fileBytes, 'catalog-file-byte-limit');
        bytes += entry.size;
      }
    }
    states.set(directory, state);
  }
  requireThat(bytes <= CAPS.diskBytes, 'catalog-run-byte-limit');
  return states;
}

function files(records: FileRecord[]): void {
  requireThat(Array.isArray(records) && records.length <= CAPS.entries, 'catalog-file-records');
  const names = new Set<string>();
  for (const file of records) {
    exactKeys(file, ['name', 'bytes', 'sha256']);
    requireThat(typeof file.name === 'string' && hash(file.sha256)
      && Number.isSafeInteger(file.bytes) && file.bytes >= 0 && file.bytes <= CAPS.fileBytes, 'catalog-file-record');
    safeName(file.name);
    requireThat(!names.has(fold(file.name)), 'catalog-duplicate-file'); names.add(fold(file.name));
  }
}

/** The fixed verifier returns reconstructed rows; a count-only or changed API fails closed. */
function checkPlan(plan: Plan): void {
  exactKeys(plan, ['version', 'engine', 'config', 'batch', 'photos', 'width', 'height', 'rows'], ['originals']);
  requireThat(plan.version === 1 && hash(plan.engine) && isRecord(plan.config)
    && plan.config.approvedSrgbWhite === true && typeof plan.config.allowHeld === 'boolean'
    && Array.isArray(plan.rows) && plan.rows.length > 0 && plan.rows.length <= CAPS.rows, 'catalog-verifier-contract');
  files(plan.batch); files(plan.photos);
  const rows = new Set<number>(), outputs = new Set<string>();
  for (const row of plan.rows) {
    exactKeys(row, ['row', 'id', 'fields', 'sku', 'master', 'masterSha256', 'photos', 'status', 'reasons',
      'fit', 'output', 'outputSha256', 'pixelSha256', 'preview']);
    requireThat(Number.isSafeInteger(row.row) && row.row > 0 && !rows.has(row.row)
      && typeof row.id === 'string' && typeof row.sku === 'string'
      && isRecord(row.fields) && Object.values(row.fields).every(v => typeof v === 'string')
      && Array.isArray(row.reasons) && row.reasons.every(r => typeof r === 'string'), 'catalog-row-contract');
    rows.add(row.row); files(row.photos);
    requireThat(row.photos.every(p => plan.photos.some(f => json(f) === json(p))), 'catalog-photo-binding');
    if (row.status === 'ready') {
      requireThat(row.id.length > 0 && safeSku(row.sku) && row.reasons.length === 0 && row.photos.length === 1
        && row.master !== null && hash(row.masterSha256)
        && plan.batch.some(f => f.name === row.master && f.sha256 === row.masterSha256)
        && row.output === `card-${String(row.row).padStart(4, '0')}-${row.id}.png`
        && hash(row.outputSha256) && hash(row.pixelSha256), 'catalog-ready-binding');
      safeName(row.output);
      requireThat(!outputs.has(fold(row.output)), 'catalog-duplicate-output'); outputs.add(fold(row.output));
    } else {
      requireThat(row.status === 'held' && plan.config.allowHeld && row.reasons.length > 0
        && row.output === null && row.outputSha256 === null && row.pixelSha256 === null && row.preview === null, 'catalog-held-binding');
    }
  }
  requireThat(outputs.size > 0, 'catalog-no-ready-cards');
}

export async function selectCatalog(root: string, allowHeld: boolean) {
  const before = await capture(root);
  const assertUnchanged = async (): Promise<void> => {
    for (const [directory, state] of before) await unchanged(join(root, directory), state);
  };
  const plan = await verify(root);
  checkPlan(plan);
  const approval = seal(plan);
  // Match the returned reconstruction to the on-disk approval and report, never derive
  // selection from JSON that the verifier did not prove.
  await assertBytes(join(root, 'evidence/plan.json'), json(plan));
  await assertBytes(join(root, 'evidence/READY.json'), json(approval));
  await assertBytes(join(root, 'report.json'), json(report(plan)));
  await assertBytes(join(root, 'COMPLETE.json'), json({ version: 1, approval: approval.digest }));
  await assertUnchanged();
  const selected = plan.rows.filter(row => row.status === 'ready');
  const held = plan.rows.length - selected.length;
  requireThat(!held || allowHeld, 'catalog-held-rows-require-allow-held');
  const byName = new Map(selected.map(row => [row.output!, row]));
  return {
    root: join(root, 'deliverables'), before: before.get('deliverables')!, selected: [...byName.keys()],
    completed: selected.length, held, approval: approval.digest,
    review: [catalogSummary(selected.length, held), `Catalog approval: ${approval.digest}`,
      `Reconstructed plan: ${join(root, 'evidence/plan.json')}; SHA-256 ${approval.planSha256}`,
      `Verified report: ${join(root, 'report.json')}; SHA-256 ${sha256(json(report(plan)))}`,
      `Checked subset opt-in: ${allowHeld}; upstream partial approval: ${plan.config.allowHeld}.`,
      'CATALOG ROW BINDINGS (upstream holds; new source/target holds are listed separately)', json(plan.rows)],
    assertUnchanged,
    assetIdentity(name: string): { id: string; attribution: string } {
      const row = byName.get(name);
      requireThat(row, 'catalog-unselected-card');
      return { id: row.id, attribution: JSON.stringify({ catalogApproval: approval.digest,
        planSha256: approval.planSha256, row: row.row, promotionId: row.id, sku: row.sku,
        photos: row.photos, master: row.master, masterSha256: row.masterSha256,
        card: row.output, cardSha256: row.outputSha256 }) };
    },
    async readCard(name: string): Promise<Buffer> {
      const row = byName.get(name);
      requireThat(row, 'catalog-unselected-card');
      const bytes = await read(join(root, 'deliverables', name), LIMITS.sourceBytes);
      requireThat(sha256(bytes) === row.outputSha256, 'catalog-card-sha256-mismatch: ' + name);
      return bytes;
    },
  };
}
