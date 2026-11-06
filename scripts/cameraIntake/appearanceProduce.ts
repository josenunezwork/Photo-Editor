import { sha256 } from '../graphicsPack/contract';
import { inspectSource, decodeSource } from '../graphicsPack/decode';
import { encoded } from '../studioAssets/images';
import { deadline } from './contract';
import { captureAppearance, type Renderer } from './appearanceCapture';
import { appearanceBytes, type AppearancePlan } from './appearancePlan';
import type { AppearanceAdmission } from './appearanceAdmission';
import type { Emit } from './produce';
import { TRANSFORM } from './appearanceProof';

export interface AppearanceRow {
  id: string; sourceSha256: string | null; sourceBytes: number; status: 'candidate' | 'held' | 'skipped'; reason: string | null;
  admission: AppearanceAdmission | null; actualStrictConsumer: boolean | null; width: number | null; height: number | null;
  renderer: Renderer | null; candidate: string | null; display: string | null; candidateSha256: string | null; pixelSha256: string | null;
}
export interface AppearanceReport {
  schemaVersion: 1; method: string; status: 'prepared'; format: 'opaque-srgb-png'; transform: string;
  candidates: number; held: number; skipped: number; newlyAccepted: number; alreadyEligible: number; providerCalls: 0; rows: AppearanceRow[];
}
export async function produceAppearance(plan: AppearancePlan, emit: Emit, started: number): Promise<AppearanceReport> {
  const rows: AppearanceRow[] = [];
  for (const source of plan.sources) {
    deadline(started);
    const row: AppearanceRow = { id: source.id, sourceSha256: source.sha256, sourceBytes: source.size, status: source.status, reason: source.reason,
      admission: source.admission, actualStrictConsumer: null, width: null, height: null, renderer: null, candidate: null, display: null, candidateSha256: null, pixelSha256: null };
    if (source.status === 'candidate') {
      const b = await appearanceBytes(plan, source);
      row.actualStrictConsumer = false;
      try { await decodeSource(b); row.actualStrictConsumer = true; } catch { /* Uplift uses the existing consumer, including its decoder. */ }
      const capture = await captureAppearance(b, plan.options.assumeSrgb, source.admission!);
      const png = await encoded(capture);
      try { inspectSource(Buffer.from(png)); }
      catch { row.status = 'held'; row.reason = 'downstream-png-admission-refused'; rows.push(row); continue; }
      row.width = capture.width; row.height = capture.height; row.renderer = capture.renderer;
      row.candidate = `deliverables/${source.id}.png`; row.display = `proof/${source.id}.png`;
      row.candidateSha256 = sha256(png); row.pixelSha256 = sha256(capture.data);
      await emit(row.display, png); await emit(row.candidate, png);
    }
    rows.push(row);
  }
  const candidates = rows.filter(r => r.status === 'candidate');
  return { schemaVersion: 1, method: plan.method, status: 'prepared', format: 'opaque-srgb-png', transform: TRANSFORM,
    candidates: candidates.length, held: rows.filter(r => r.status === 'held').length, skipped: rows.filter(r => r.status === 'skipped').length,
    newlyAccepted: candidates.filter(r => r.actualStrictConsumer === false).length, alreadyEligible: candidates.filter(r => r.actualStrictConsumer === true).length,
    providerCalls: 0, rows };
}
