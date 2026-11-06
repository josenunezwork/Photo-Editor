/** Serial immutable production with row receipts and explicit partial-run recovery. */
import path from 'node:path';
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { LIMITS, sha, requireThat, validateTemplate, planRows, exactKeys } from './core.mjs';
import { readBounded, safeDirectory, publish, publishJson, decodePng, encodePng, opaque } from './files.mjs';
import { inspectFont } from './font.mjs';
import { createRenderer, composeField, verifyPixels } from './render.mjs';

export async function sourceDigest() {
  const names = ['core.mjs', 'files.mjs', 'font.mjs', 'render.mjs', 'producer.mjs'];
  const chunks = [];
  for (const name of names) chunks.push(await readBounded(fileURLToPath(new URL(name, import.meta.url)), 100_000));
  return sha(Buffer.concat(chunks));
}
export async function captureTemplate(file) {
  const templateBytes = await readBounded(file, 64_000);
  const template = validateTemplate(JSON.parse(templateBytes.toString('utf8')));
  const base = path.dirname(path.resolve(file));
  const backgroundBytes = await readBounded(path.resolve(base, template.background), LIMITS.fileBytes);
  const fontBytes = await readBounded(path.resolve(base, template.font), LIMITS.fontBytes);
  const background = decodePng(backgroundBytes); opaque(background); inspectFont(fontBytes);
  requireThat(background.width === template.width && background.height === template.height, 'Background/template dimensions disagree');
  return { template, backgroundBytes, fontBytes, background };
}
async function writeDesign(dir, design) {
  const template = { ...design.template, background: 'background.png', font: 'font.ttf' };
  const templateBytes = Buffer.from(JSON.stringify(template, null, 2) + '\n');
  const record = { version: 1, templateSha256: sha(templateBytes), backgroundSha256: sha(design.backgroundBytes), fontSha256: sha(design.fontBytes), renderer: 'literal-latin-codepoints-v1' };
  await publish(dir, 'template.json', templateBytes); await publish(dir, 'background.png', design.backgroundBytes); await publish(dir, 'font.ttf', design.fontBytes);
  await publishJson(dir, 'design.json', record);
  return sha(Buffer.from(JSON.stringify(record)));
}
export async function loadDesign(dir) {
  await safeDirectory(dir);
  const record = JSON.parse((await readBounded(path.join(dir, 'design.json'), 2048)).toString('utf8'));
  exactKeys(record, ['version', 'templateSha256', 'backgroundSha256', 'fontSha256', 'renderer'], 'Design record');
  requireThat(record.version === 1 && record.renderer === 'literal-latin-codepoints-v1', 'Unsupported design version');
  const templateBytes = await readBounded(path.join(dir, 'template.json'), 64_000);
  const fontBytes = await readBounded(path.join(dir, 'font.ttf'), LIMITS.fontBytes);
  const backgroundBytes = await readBounded(path.join(dir, 'background.png'), LIMITS.fileBytes);
  requireThat(sha(templateBytes) === record.templateSha256 && sha(fontBytes) === record.fontSha256 && sha(backgroundBytes) === record.backgroundSha256, 'Frozen design changed; prepare and review again');
  const template = validateTemplate(JSON.parse(templateBytes.toString('utf8')));
  requireThat(template.background === 'background.png' && template.font === 'font.ttf', 'Invalid frozen asset names');
  const background = decodePng(backgroundBytes); opaque(background); const font = inspectFont(fontBytes);
  requireThat(background.width === template.width && background.height === template.height, 'Background/template dimensions disagree');
  return { template, templateBytes, backgroundBytes, fontBytes, background, font, digest: sha(Buffer.from(JSON.stringify(record))) };
}
export async function renderRow(design, renderer, row) {
  const reasons = [...row.reasons], proofs = [], masks = [];
  if (reasons.length) return { reasons };
  for (const slot of design.template.slots) {
    try {
      const text = row.fields[slot.field], glyphIds = design.font.coverage(text);
      const { mask, proof } = await renderer.field(text, slot);
      proofs.push({ field: slot.field, ...proof, glyphIds }); masks.push({ slot, mask, proof });
    } catch (error) { reasons.push({ field: slot.field, code: String(error.message).split('\n')[0].replace(/^page.evaluate: (Error: )?/, '').slice(0, 240) }); }
  }
  if (reasons.length) return { reasons };
  const { template, background } = design;
  const expected = Buffer.from(background.data);
  for (const { slot, mask, proof } of masks) composeField(expected, template.width, template.height, slot, mask, proof);
  const png = encodePng(template.width, template.height, expected);
  verifyPixels(decodePng(png), expected, background.data, template);
  return { reasons, png, proofs };
}
export async function prepare(templateFile, sampleFile, out) {
  const design = await captureTemplate(templateFile);
  design.font = inspectFont(design.fontBytes);
  const csv = await readBounded(sampleFile, LIMITS.csvBytes), rows = planRows(csv, design.template);
  const renderer = await createRenderer(design.fontBytes);
  try {
    const sample = await renderRow(design, renderer, rows[0]);
    requireThat(!sample.reasons.length, `Sample row is held: ${JSON.stringify(sample.reasons)}`);
    const dir = await safeDirectory(out, true), digest = await writeDesign(dir, design);
    await publish(dir, 'proof.png', sample.png);
    await publishJson(dir, 'proof.json', { row: rows[0], fields: sample.proofs, designDigest: digest, browser: renderer.version });
    return { design: dir, approval: digest, instruction: 'Inspect proof.png at native size and proof.json before approving this digest in run.' };
  } finally { await renderer.close(); }
}
export async function run({ designDir, approval, csvFile, out, signal, onRow }) {
  const start = performance.now(), design = await loadDesign(designDir);
  requireThat(approval === design.digest, 'Approval digest does not match frozen design');
  const csv = await readBounded(csvFile, LIMITS.csvBytes), rows = planRows(csv, design.template);
  const dir = await safeDirectory(out, true);
  await writeDesign(dir, design); await publish(dir, 'rows.csv', csv);
  const renderer = await createRenderer(design.fontBytes);
  const receipt = { version: 1, designDigest: design.digest, csvSha256: sha(csv), sourceSha256: await sourceDigest(), browser: renderer.version, platform: process.platform, rows: rows.length, limits: LIMITS, providerCalls: 0, providerSpend: 0 };
  let completed = 0, held = 0, failure = null, outputBytes = 0; const results = [];
  try {
    await publishJson(dir, 'run.json', receipt);
    for (const row of rows) {
      if (signal?.aborted) break;
      const result = await renderRow(design, renderer, row);
      if (signal?.aborted) break;
      const rowReceipt = { ...row, status: result.reasons.length ? 'held' : 'completed', reasons: result.reasons, fields: row.fields, proofs: result.proofs ?? [], fileSha256: result.png ? sha(result.png) : null };
      if (result.png) { requireThat(outputBytes + result.png.length <= 512 * 1024 * 1024, 'Run exceeds 512 MiB output cap'); await publish(dir, row.filename, result.png); outputBytes += result.png.length; }
      await publishJson(dir, `receipt-${String(row.row).padStart(4, '0')}.json`, rowReceipt);
      results.push(rowReceipt); if (result.png) completed++; else held++;
      if (onRow) await onRow(rowReceipt);
    }
  } catch (error) { failure = String(error.message); }
  finally { await renderer.close(); }
  const summary = { ...receipt, completed, held, unfinished: rows.length - completed - held, cancelled: !!signal?.aborted, failure, outputBytes, wallSeconds: (performance.now() - start) / 1000 };
  summary.secondsPerOutput = completed ? summary.wallSeconds / completed : null;
  await publishJson(dir, 'summary.json', summary);
  await publish(dir, 'review.html', Buffer.from(reviewHtml(summary, rows, results)));
  return { ...summary, output: dir };
}
function html(value) { return String(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])); }
function reviewHtml(summary, rows, results) {
  const exceptions = rows.filter(r => results.find(x => x.row === r.row)?.status !== 'completed');
  const exceptionHtml = exceptions.map(r => {
    const result = results.find(x => x.row === r.row);
    return `<li><a href="#row-${r.row}">Row ${r.row}</a>, ID <code>${html(r.id)}</code>: ${result ? html(result.reasons.map(x => x.field + ': ' + x.code).join('; ')) : 'unfinished'}</li>`;
  }).join('');
  const rowHtml = rows.map(r => {
    const result = results.find(x => x.row === r.row);
    return `<li id="row-${r.row}">Row ${r.row}: <code>${html(r.id)}</code> — ${result ? html(result.status) : 'unfinished'}${result ? ` · <a href="receipt-${String(r.row).padStart(4, '0')}.json" aria-label="Receipt for row ${r.row}, ID ${html(r.id)}">Receipt</a>` : ''}${result?.status === 'completed' ? ` · <a href="${html(r.filename)}" aria-label="Open PNG for row ${r.row}, ID ${html(r.id)}; inspect at 100%">Open PNG — inspect at 100%</a>` : ''}${result?.reasons.length ? `<p>${html(result.reasons.map(x => x.field + ': ' + x.code).join('; '))}</p>` : ''}</li>`;
  }).join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"><title>Data Merge Review</title><style>body{font:16px system-ui;background:#1f1f22;color:#ececf0;margin:32px;max-width:1000px;line-height:1.5}a{color:#9fc3ff}a:focus-visible{outline:2px solid #ececf0;outline-offset:4px}li{margin:14px 0}code{word-break:break-all}#exceptions{border:1px solid #a08a33;padding:16px 24px;border-radius:6px}</style><h1>Data Merge Review</h1><p>${summary.completed} completed · ${summary.held} held · ${summary.unfinished} unfinished</p><section id="exceptions"><h2>Exceptions to Review</h2>${exceptions.length ? `<ul>${exceptionHtml}</ul>` : '<p>No held or unfinished rows.</p>'}<a href="#all-rows">All rows and output links</a></section><p>Only receipt-backed PNG files are deliveries. Run audit after interruption. Inspect each PNG at 100% to review visual hierarchy; machine fit does not approve the design.</p><p><a href="summary.json">Run summary</a> · <a href="rows.csv">Frozen CSV</a></p><h2 id="all-rows">All Rows</h2><ol>${rowHtml}</ol></html>`;
}

export async function audit(dir) {
  await safeDirectory(dir);
  const design = await loadDesign(dir);
  const manifest = JSON.parse((await readBounded(path.join(dir, 'run.json'), 16_000)).toString('utf8'));
  const csv = await readBounded(path.join(dir, 'rows.csv'), LIMITS.csvBytes);
  requireThat(manifest.designDigest === design.digest && manifest.csvSha256 === sha(csv) && manifest.sourceSha256 === await sourceDigest(), 'Stale or edited run proof');
  const rows = planRows(csv, design.template), names = new Set(await readdir(dir));
  requireThat(manifest.rows === rows.length, 'Run row count mismatch');
  const renderer = await createRenderer(design.fontBytes); let completed = 0, held = 0, unfinished = 0;
  const files = [], exceptions = [];
  try {
    requireThat(manifest.browser === renderer.version && manifest.platform === process.platform, 'Audit requires original renderer version/platform');
    for (const row of rows) {
      const receiptName = `receipt-${String(row.row).padStart(4, '0')}.json`;
      if (!names.has(receiptName)) { unfinished++; continue; }
      const record = JSON.parse((await readBounded(path.join(dir, receiptName), 64_000)).toString('utf8'));
      requireThat(record.row === row.row && record.id === row.id && record.filename === row.filename && JSON.stringify(record.fields) === JSON.stringify(row.fields), `Row ${row.row}: content binding changed`);
      const expected = await renderRow(design, renderer, row);
      requireThat(JSON.stringify(record.reasons) === JSON.stringify(expected.reasons), `Row ${row.row}: stale fit proof`);
      if (expected.reasons.length) { requireThat(record.status === 'held' && record.fileSha256 === null && (!row.filename || !names.has(row.filename)), `Row ${row.row}: held output exists`); held++; exceptions.push({ row: row.row, id: row.id, reasons: expected.reasons }); continue; }
      const bytes = await readBounded(path.join(dir, row.filename), LIMITS.fileBytes);
      requireThat(record.status === 'completed' && sha(bytes) === record.fileSha256 && bytes.equals(expected.png) && JSON.stringify(record.proofs) === JSON.stringify(expected.proofs), `Row ${row.row}: output or proof mismatch`);
      decodePng(bytes); completed++; files.push(row.filename);
    }
  } finally { await renderer.close(); }
  const orphans = [...names].filter(name => (name.endsWith('.png') && name !== 'background.png' && !files.includes(name)) || name.endsWith('.pending'));
  return { completed, held, unfinished, exceptions, orphans, verifiedFiles: files, providerCalls: 0, providerSpend: 0 };
}
