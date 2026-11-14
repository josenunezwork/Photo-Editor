import { readFile, realpath, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { decodeSource } from '../graphicsPack/decode';
import { CutoutChild } from '../marketplaceBatch/pythonChild';
import { CatalogueUsageError, type PresentationSpec } from './spec';
import { builtinStages, type StageRegistry } from './stages';

export interface PreflightRow { stage: string; status: 'ready' | 'unused' | 'error'; requirement: string; remedy: string }
export async function preflight(spec: PresentationSpec, specFile: string, log: (line: string) => void, registry: StageRegistry = builtinStages): Promise<{ rows: PreflightRow[]; markFile: string | null }> {
  const rows: PreflightRow[] = [];
  const [major, minor] = process.versions.node.split('.').map(Number);
  rows.push({ stage: 'all shipped stages', status: major! > 20 || major === 20 && minor! >= 19 ? 'ready' : 'error', requirement: 'Node >=20.19 (24 LTS recommended)', remedy: 'Run with Node 24 LTS; npm ci in this worktree' });
  for (const slot of ['separation', 'tone'] as const) {
    const stage = registry[slot].get(spec.stages[slot]);
    let error: string | null = null;
    try { if (!stage || stage.localOnly !== true) throw new Error(`backend ${spec.stages[slot]} is unavailable; installed: ${[...registry[slot].keys()].join(', ')}`); await stage.preflight(); }
    catch (e) { error = e instanceof Error ? e.message : String(e); }
    rows.push({ stage: slot, status: error ? 'error' : 'ready', requirement: error ?? spec.stages[slot], remedy: `Choose an installed local ${slot} stage in spec.stages.${slot}` });
  }
  const child = new CutoutChild();
  try {
    const hello = await Promise.race([child.request({ op: 'hello' }), new Promise<never>((_, reject) => {
      const timer = setTimeout(() => reject(new Error('Python startup exceeded 15 s')), 15_000); timer.unref();
    })]);
    if (!hello.ok) throw new Error(String(hello.error));
    rows.push({ stage: 'marketplace', status: 'ready', requirement: 'python3 -I, NumPy, SciPy, local helper handshake', remedy: 'None' });
  } catch (error) {
    rows.push({ stage: 'marketplace', status: 'error', requirement: error instanceof Error ? error.message : String(error), remedy: 'Install python3 with numpy and scipy available under python3 -I; test python3 -I -c "import numpy, scipy"' });
  } finally { await child.close(); }
  rows.push({ stage: 'container / GPU / browser', status: 'unused', requirement: 'Not required by these CPU stages', remedy: 'None' },
    { stage: 'SAM / provider / web delivery', status: 'unused', requirement: 'No model, provider, download or web:delivery requested (web:delivery separately requires Node 24)', remedy: 'None; no automatic fallback' });
  let markFile: string | null = null;
  if (spec.mark) {
    try {
      markFile = await realpath(resolve(specFile, '..', spec.mark.file));
      if ((await stat(markFile)).size > 32 * 1024 ** 2) throw new Error('mark exceeds 32 MiB');
      const image = await decodeSource(await readFile(markFile));
      let visible = false, transparent = false;
      for (let i = 3; i < image.data.length; i += 4) { visible ||= image.data[i]! > 0; transparent ||= image.data[i]! < 255; }
      if (!visible || !transparent) throw new Error('mark requires visible pixels and transparency');
      for (const size of spec.sizes) if (image.width + 2 * spec.mark.inset > size.width || image.height + 2 * spec.mark.inset > size.height) throw new Error('mark plus inset does not fit size ' + size.name);
      rows.push({ stage: 'mark', status: 'ready', requirement: 'Supplied transparent PNG/JPEG decoder, native placement', remedy: 'None' });
    } catch (error) {
      rows.push({ stage: 'mark', status: 'error', requirement: error instanceof Error ? error.message : String(error), remedy: 'Supply a readable transparent PNG mark that fits every canvas with its inset, relative to the spec file; or set mark: null' });
    }
  }
  log('| Stage | Status | Requirement | Remedy |'); log('| --- | --- | --- | --- |');
  for (const row of rows) log('| ' + [row.stage, row.status, row.requirement, row.remedy].map(cell => cell.replaceAll('|', '/').replaceAll('\n', ' ')).join(' | ') + ' |');
  if (rows.some(row => row.status === 'error')) throw new CatalogueUsageError('Environment preflight failed; follow the remedies above. No output work started.');
  return { rows, markFile };
}
