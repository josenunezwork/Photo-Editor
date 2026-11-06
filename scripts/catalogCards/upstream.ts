import { join } from 'node:path';
import { isRecord } from '@/lib/guards';
import { read } from './io';
import { CAPS, json, requireThat, type Rect } from './contract';

interface SourceRow { row: number; id: string; fields: Record<string, string>; filename: string | null; reasons: { field: string; code: string }[] }
interface Template { width: number; height: number; slots: (Rect & { field: string })[]; prohibited: Rect[] }
export interface MasterRaster { width: number; height: number; data: Buffer }
interface Audit { completed: number; held: number; unfinished: number; orphans: string[]; verifiedFiles: string[];
  exceptions: { row: number; id: string; reasons: { field: string; code: string }[] }[] }
interface Core { validateTemplate(value: unknown): Template; planRows(bytes: Buffer, template: Template): SourceRow[] }
interface Producer { audit(root: string): Promise<Audit> }
interface Files { decodePng(bytes: Buffer): MasterRaster }

export async function dependencies(): Promise<{ core: Core; producer: Producer; files: Files }> {
  const corePath = '../dataMerge/core.mjs', producerPath = '../dataMerge/producer.mjs', filesPath = '../dataMerge/files.mjs';
  return { core: await import(corePath) as Core, producer: await import(producerPath) as Producer, files: await import(filesPath) as Files };
}
export async function preflight(root: string): Promise<{ template: Template; rows: SourceRow[] }> {
  const { core } = await dependencies();
  const template = core.validateTemplate(JSON.parse((await read(join(root, 'template.json'), 64_000)).toString('utf8')));
  const rows = core.planRows(await read(join(root, 'rows.csv'), 1024 ** 2), template);
  requireThat(rows.length > 0 && rows.length <= CAPS.rows, 'catalog-row-cap');
  requireThat(rows.length * template.width * template.height <= CAPS.cardPixels, 'catalog-pixel-work-cap');
  return { template, rows };
}
export async function audited(root: string, names: string[], rows: SourceRow[]): Promise<Audit> {
  const { producer } = await dependencies();
  const result = await producer.audit(root);
  requireThat(result.unfinished === 0 && result.orphans.length === 0 && result.completed + result.held === rows.length, 'unfinished-or-orphan-upstream');
  const summary: unknown = JSON.parse((await read(join(root, 'summary.json'), CAPS.jsonBytes)).toString('utf8'));
  requireThat(isRecord(summary) && summary.unfinished === 0 && summary.cancelled === false && summary.failure === null
    && summary.completed === result.completed && summary.held === result.held && summary.rows === rows.length, 'unfinished-or-inconsistent-upstream-summary');
  const expected = ['template.json', 'background.png', 'font.ttf', 'proof.png', 'proof.json', 'design.json',
    'rows.csv', 'run.json', 'summary.json', 'review.html', ...rows.map(r => `receipt-${String(r.row).padStart(4, '0')}.json`), ...result.verifiedFiles];
  requireThat(json([...names].sort()) === json(expected.sort()), 'unexpected-upstream-file-set');
  return result;
}
