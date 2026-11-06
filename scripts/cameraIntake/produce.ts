import { sha256 } from '../graphicsPack/contract';
import { decodeSource, inspectSource } from '../graphicsPack/decode';
import { encoded, overview } from '../studioAssets/images';
import { deadline, refuse } from './contract';
import { admitJpeg } from './jpeg';
import { orient } from './orientation';
import { outputName, sourceBytes, type Evidence, type Plan } from './plan';

export interface Row {
  source: string; sourceSha256: string | null; sourceBytes: number; status: 'delivered' | 'held' | 'skipped';
  reason: string | null; evidence: Evidence | null; output: string | null; outputSha256: string | null;
  pixelSha256: string | null; width: number | null; height: number | null; preview: string | null;
}
export interface Report {
  schemaVersion: 1; method: string; status: 'complete' | 'partial'; delivered: number; held: number; skipped: number;
  newlyAdmitted: number; alreadyEligible: number; providerCalls: 0; rows: Row[];
}
export type Emit = (name: string, bytes: Uint8Array | string) => Promise<void>;

export async function produce(plan: Plan, emit: Emit, started: number): Promise<Report> {
  const rows: Row[] = [];
  for (const [index, source] of plan.sources.entries()) {
    deadline(started);
    const row: Row = { source: source.name, sourceSha256: source.sha256, sourceBytes: source.size,
      status: source.status === 'candidate' ? 'held' : source.status, reason: source.reason, evidence: source.admission,
      output: null, outputSha256: null, pixelSha256: null, width: null, height: null, preview: null };
    if (source.status === 'candidate') {
      const admission = admitJpeg(await sourceBytes(plan, source), plan.options.assumeSrgb);
      let decoded: Awaited<ReturnType<typeof decodeSource>>;
      try { decoded = await decodeSource(admission.carrier); }
      catch (error) {
        if (!(error instanceof Error) || error instanceof RangeError || error instanceof TypeError
          || /memory|allocation|resolution|heap/iu.test(error.message)) refuse('decoder-resource-or-internal-failure');
        row.reason = 'jpeg-entropy-decode-refused'; rows.push(row); continue;
      }
      const result = orient(decoded, admission.orientation), png = await encoded(result);
      try { inspectSource(Buffer.from(png)); }
      catch { row.reason = 'downstream-png-admission-refused'; rows.push(row); continue; }
      if (result.data.some((value, i) => i % 4 === 3 && value !== 255)) refuse('nonopaque-jpeg-decoder-result');
      row.status = 'delivered'; row.reason = null; row.output = 'deliverables/' + outputName(source);
      row.outputSha256 = sha256(png); row.pixelSha256 = sha256(result.data); row.width = result.width; row.height = result.height;
      row.preview = `proof/preview-${String(index + 1).padStart(3, '0')}.png`;
      await emit(row.output, png);
      await emit(row.preview, await encoded(overview(result)));
    }
    rows.push(row);
  }
  const delivered = rows.filter(r => r.status === 'delivered'), held = rows.filter(r => r.status === 'held').length;
  return { schemaVersion: 1, method: plan.method, status: held ? 'partial' : 'complete', delivered: delivered.length,
    held, skipped: rows.filter(r => r.status === 'skipped').length,
    newlyAdmitted: delivered.filter(r => !r.evidence?.alreadyEligible).length,
    alreadyEligible: delivered.filter(r => r.evidence?.alreadyEligible).length, providerCalls: 0, rows };
}
