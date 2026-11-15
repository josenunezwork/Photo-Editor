import { writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import type { LookMetrics } from './metrics';
import { timingSummary } from './metrics';
export interface Result {
  photo: string; sha256: string; width: number; height: number; id: string; label: string; request: string;
  draft: boolean; timeToDraftMs: number | null; responseMs: number | null; reply: string; error: string | null;
  flags: string[]; metrics: LookMetrics | null; before: string | null; after: string | null; sheet: string;
}
export const NO_DRAFT_MEANING = 'No-draft replies are grouped as refusals, including already-satisfied advice and tool guidance.';
export const htmlText = (text: string) => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export function summary(rows: Result[]) {
  return { photos: new Set(rows.map(r => r.photo)).size, requests: rows.length, drafts: rows.filter(r => r.draft).length,
    errors: rows.filter(r => r.error).length, refusals: rows.filter(r => !r.error && !r.draft).length,
    slowDrafts: rows.filter(r => r.flags.includes('slow')).length,
    nearlyIdentical: rows.filter(r => r.flags.includes('nearly-identical')).length,
    clipping: rows.filter(r => r.flags.includes('clipping')).length, colourCast: rows.filter(r => r.flags.includes('colour-cast')).length,
    timing: timingSummary(rows) };
}
export const severity = (row: Result) => row.flags.reduce((n, f) => n + ({ error: 100, refusal: 20, slow: 10, clipping: 5, 'colour-cast': 5, 'nearly-identical': 2 }[f] ?? 0), 0);
export async function contactSheet(page: Page, out: string, rows: Result[]) {
  const cards = [{ label: 'Before', after: rows[0]?.before, flags: [] as string[] }, ...rows];
  const content = await Promise.all(cards.map(async row => `<figure><img src="${row.after ? 'data:image/png;base64,' + (await readFile(join(out, row.after))).toString('base64') : ''}" alt="${htmlText(row.label)}"><figcaption>${htmlText(row.label)}<br><span>${htmlText(row.flags.join(', '))}</span></figcaption></figure>`));
  await page.setViewportSize({ width: 1120, height: 900 });
  await page.setContent(`<html><head><style>body{margin:16px;background:#222;color:#eee;font:14px system-ui}main{display:grid;grid-template-columns:repeat(4,264px);gap:8px}figure{margin:0;background:#333;padding:4px}img{display:block;width:256px;height:256px;object-fit:contain;background:#444}figcaption{height:58px;padding:4px}span{color:#ffbd85;font-size:12px}</style></head><body><h1>${htmlText(rows[0]!.photo)}</h1><p>Unkept Ask drafts · screen render at 1440 × 900 · flags are review hints</p><main>${content.join('')}</main></body></html>`);
  await page.locator('img').evaluateAll(async images => { await Promise.all(images.map(i => (i as HTMLImageElement).decode().catch(() => {}))); });
  await page.screenshot({ path: join(out, rows[0]!.sheet), fullPage: true });
}
export async function writeIndex(out: string, rows: Result[]) {
  const stats = summary(rows), flagged = rows.filter(r => r.flags.length).sort((a, b) => severity(b) - severity(a) || (b.timeToDraftMs ?? 0) - (a.timeToDraftMs ?? 0));
  const sheets = [...new Map(rows.map(r => [r.photo, r.sheet])).entries()];
  await writeFile(join(out, 'summary.json'), JSON.stringify(stats, null, 2) + '\n');
  await writeFile(join(out, 'index.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><title>Ask photo judge</title><style>body{background:#202124;color:#eee;font:16px system-ui;margin:24px}a{color:#9cceff}img{width:100%;max-width:1120px}table{border-collapse:collapse;font-size:14px;width:100%}td{overflow-wrap:anywhere}details{margin:12px 0}td,th{padding:8px;border:1px solid #555}pre{white-space:pre-wrap}summary{cursor:pointer}</style><h1>Ask on real photographs</h1><p>${stats.photos} photos · ${stats.requests} requests · ${stats.drafts} drafts</p><table aria-label="Review flag counts"><tr>${['Errors', 'Refusals / no draft', 'Slower than 3 s', 'Nearly identical', 'Clipping', 'Colour cast'].map(label => `<th>${label}</th>`).join('')}</tr><tr>${[stats.errors, stats.refusals, stats.slowDrafts, stats.nearlyIdentical, stats.clipping, stats.colourCast].map(count => `<td>${count}</td>`).join('')}</tr></table><details><summary>Draft timing by photograph size</summary><table><tr><th>Photo size</th><th>Drafts</th><th>Median</th><th>Worst</th></tr>${stats.timing.map(row => `<tr><td>${htmlText(row.band)}</td><td>${row.drafts}</td><td>${row.medianMs === null ? '—' : (row.medianMs / 1000).toFixed(2) + ' s'}</td><td>${row.worstMs === null ? '—' : (row.worstMs / 1000).toFixed(2) + ' s'}</td></tr>`).join('')}</table></details><details><summary>How to read the flags</summary><p>${htmlText(NO_DRAFT_MEANING)} Review hints from 512 px thumbnails of the whole displayed photo; not full-resolution image-quality verdicts. Intentional monochrome and warm looks can trigger cast flags. Hue on grey is undefined: use neutral cast-vector displacement &gt; 0.025, or circular hue shift &gt; 8° with displacement &gt; 0.01. Neutral-border eligibility: at least 60% of the outer 10% border has RGB range ≤ 15 and mean ≥ 100. Newly clipped: &gt; 2% of pixels suffer unrequested tonal blowout or crush (channels starting inside 8..246 reaching 0 or 255, excluding single-channel chromatic gamut saturation where midtone luminance stays within 18..238, and excluding directions explicitly requested such as Noir, high contrast, low key or darker). MAD &lt; 1/255; slow &gt; 3000 ms. No Keep is clicked.</p></details><h2>Flags (${flagged.length})</h2><table><tr><th>Photo / look</th><th>Flags</th><th>Draft ms</th><th>Reply / error</th></tr>${flagged.map(r => `<tr><td><a href="${r.sheet}">${htmlText(r.photo)} — ${htmlText(r.label)}</a></td><td>${htmlText(r.flags.join(', '))}</td><td>${r.timeToDraftMs ?? '—'}</td><td>${htmlText(r.error ?? r.reply)}</td></tr>`).join('')}</table><h2>Contact sheets</h2>${sheets.map(([photo, sheet]) => `<details open><summary>${htmlText(photo)}</summary><a href="${sheet}"><img loading="lazy" src="${sheet}" alt="${htmlText(photo)} contact sheet"></a></details>`).join('')}</html>`);
}
