#!/usr/bin/env node
/** Reviewed physical deltas from complete normal retail releases. See docs/RETAIL_REPRINTS.md. */
import path from 'node:path';
import { lstat } from 'node:fs/promises';
import { createRenderer } from '../dataMerge/render.mjs';
import { checkPdf } from '../retailTickets/pdf.mjs';
import { physicalDelta } from './delta.mjs';
import { sha, requireThat, safeDirectory, publish, publishJson, json, eq, identity, get, readJson, inventory, shapeOf, tickets, holdIdentities, marker } from './io.mjs';
const ROOT = path.resolve(import.meta.dirname, '../..');
const SOURCE_NAMES = ['tickets.pdf', 'report.json', 'proof.json', 'review.html', 'manifest.json', 'completed.json'];
const SOURCE_SHAPE = shapeOf(SOURCE_NAMES);
const GEOMETRY = { page: [612, 792], margin: 36, cell: [180, 144], columns: 3, rows: 5, xDimension: 0.96, quietModules: 10, barHeight: 36, barY: 84 };
const OWN = ['cli.mjs', 'io.mjs', 'delta.mjs', 'supported.json'].map(name => `scripts/retailReprints/${name}`);
const unsupported = 'Differing or unsupported design, font, encoder or runtime. Use a qualified full reprint.';
const digest = value => sha(json(value));
const validSha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const minimal = row => ({ row: row.row, fields: row.fields, holds: row.holds });
const pdfNames = prints => ['report.json', 'removals.html', ...(prints ? ['tickets.pdf'] : [])];
const privateShape = prints => ({ 'report.json': null, 'review.html': null, ...(prints ? {
  'subset.csv': null, 'subset-work': { 'plan.json': null, public: shapeOf(SOURCE_NAMES.filter(x => x !== 'completed.json')) }, 'subset-release': SOURCE_SHAPE,
} : {}) });
const workShape = prints => ({ ...privateShape(prints), public: shapeOf([...pdfNames(prints), 'manifest.json']), 'plan.json': null });
async function sources() {
  const supported = await readJson(path.join(import.meta.dirname, 'supported.json'));
  const actual = Object.fromEntries(await Promise.all(Object.keys(supported).map(async name => [name, sha(await get(path.join(ROOT, name)))])));
  requireThat(eq(supported, actual), unsupported);
  return Object.fromEntries([...Object.entries(actual), ...await Promise.all(OWN.map(async name => [name, sha(await get(path.join(ROOT, name)))]))]);
}
async function runtime(font) {
  const renderer = await createRenderer(font);
  try { return renderer.identity; } finally { await renderer.close(); }
}
function validateRows(report, proof) {
  requireThat(report.version === 1 && ['complete', 'eligible-only'].includes(report.edition) && Array.isArray(report.rows) && report.rows.length > 0 && report.rows.length <= 300, 'Unsupported complete edition report');
  for (const [index, row] of report.rows.entries()) {
    requireThat(row.row === index + 1 && row.fields && eq(Object.keys(row.fields).sort(), ['id', 'price', 'product', 'sku']) && Object.values(row.fields).every(value => typeof value === 'string' && value.length <= 16384), 'Invalid literal source row');
    requireThat(Array.isArray(row.holds) && row.holds.length <= 20 && row.holds.every(h => typeof h.field === 'string' && typeof h.reason === 'string'), 'Invalid held row');
  }
  const ready = report.rows.filter(row => !row.holds.length);
  requireThat(ready.length > 0 && report.admitted === ready.length && report.held === report.rows.length - ready.length && report.rowCount === report.rows.length && report.pages === Math.ceil(ready.length / 15), 'Invalid source edition counts');
  requireThat(proof.version === 1 && eq(proof.geometry, GEOMETRY) && proof.barcode === 'ordinary Code 128 B' && Array.isArray(proof.rows) && proof.rows.length === ready.length, unsupported);
  const expected = ready.map((row, index) => {
    requireThat(row.page === Math.floor(index / 15) + 1 && row.cell === index % 15 + 1, 'Invalid source card order');
    return { row: row.row, page: row.page, cell: row.cell, sku: row.fields.sku, price: row.fields.price, symbol: row.symbol, text: row.text };
  });
  requireThat(eq(expected, proof.rows), 'Source report and proof differ');
}
async function release(dir, approval, implementation) {
  requireThat(validSha(approval), 'An independently retained source SHA256 is required');
  const snapshot = await inventory(dir, SOURCE_SHAPE);
  await tickets('verify', '--out', dir, '--approve', approval);
  const [manifest, report, proof] = await Promise.all(['manifest.json', 'report.json', 'proof.json'].map(async name => {
    const bytes = await get(path.join(dir, name));
    requireThat(sha(bytes) === snapshot[name].sha256, 'Consumed source bytes differ from verified inventory');
    const value = JSON.parse(bytes.toString('utf8'));
    if (name === 'manifest.json') requireThat(bytes.equals(json(value)) && sha(bytes) === approval, 'Source manifest bytes differ from approval');
    return value;
  }));
  const supported = Object.fromEntries(Object.keys(await readJson(path.join(import.meta.dirname, 'supported.json'))).map(name => [name, implementation[name]]));
  requireThat(eq(Object.keys(manifest.hashes).sort(), ['proof.json', 'report.json', 'review.html', 'tickets.pdf']), 'Invalid source manifest inventory');
  for (const [name, expected] of Object.entries(manifest.hashes)) requireThat(snapshot[name].sha256 === expected, 'Captured source bytes differ from approved manifest');
  requireThat(eq(manifest.implementation, supported) && manifest.node === process.version, unsupported);
  requireThat((await get(path.join(dir, 'completed.json'))).equals(json({ version: 1, approval })), 'Source completion marker bytes differ');
  validateRows(report, proof);
  requireThat(proof.fontSha256 === manifest.fontSha256 && proof.sourceCsvSha256 === manifest.sourceCsvSha256 && validSha(manifest.fontSha256) && validSha(manifest.sourceCsvSha256), 'Invalid source proof binding');
  requireThat(eq(snapshot, await inventory(dir, SOURCE_SHAPE)), 'Source release changed during verification');
  return { dir, approval, snapshot, manifest, report, proof };
}
function scopeReport(old, current, catalog) {
  const delta = physicalDelta(old.report.rows, current.report.rows);
  const noWork = delta.demanded.length === 0 && delta.removals.length === 0;
  const summary = {
    version: 1, catalog, sameCatalogConfirmed: true,
    previousReady: old.report.admitted, currentReady: current.report.admitted, previousHeld: old.report.held, currentHeld: current.report.held,
    ...delta.counts, printCopies: delta.demanded.length, updatePages: Math.ceil(delta.demanded.length / 15), fullCurrentPages: current.report.pages,
    message: noWork ? 'No ticket changes. No PDF produced. Reordering alone does not change physical tickets. Existing held rows remain visible as unchanged holds. Review any unresolved groups separately.' : 'Review the demanded cards and separate old-label removal proposals before approval. Held and ambiguous goods have no automatic floor action.',
    previousApproval: old.approval, currentApproval: current.approval,
  };
  return { summary, demanded: delta.demanded.map(minimal), removals: delta.removals, reviews: delta.reviews.map(r => ({ ...r, previous: r.previous.map(minimal), current: r.current.map(minimal) })), previous: old.report.rows.map(minimal), current: current.report.rows.map(minimal) };
}
const style = '<style>body{font:15px system-ui;max-width:1200px;margin:32px auto;padding:0 24px;color:#111;background:white}table{border-collapse:collapse;width:100%;margin:16px 0}th,td{border:1px solid #777;padding:8px;text-align:left;vertical-align:top;white-space:pre-wrap;overflow-wrap:anywhere}th{background:#eee}object{width:100%;height:850px}p{line-height:1.5}@media print{body{margin:0;font-size:11pt}tr{break-inside:avoid}thead{display:table-header-group}.screen{display:none}}@page{size:Letter;margin:0.6in}</style>';
const documentHtml = (title, body) => Buffer.from(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>${style}<body><h1>${esc(title)}</h1>${body}</body></html>`);
function removalsHtml(report) {
  const rows = report.removals.map(row => `<tr><td>□</td><td>${esc(row.sku)}</td><td>${esc(row.product)}</td><td>${esc(row.price)}</td><td>${row.copies}</td></tr>`).join('');
  return documentHtml('Reviewed Old-Label Removal List', `<p>${esc(report.summary.catalog)}</p><p>Proposed removals only. Approve the card proof and complete scope before floor work. Identify the old literal product, price and SKU; no aisle or stock location is inferred. Exact duplicates are aggregate quantities.</p>${rows ? `<table><thead><tr><th>Done</th><th>Old SKU</th><th>Old product</th><th>Old literal price</th><th>Quantity</th></tr></thead><tbody>${rows}</tbody></table>` : '<p>No old-label removal actions.</p>'}<p>Never remove a label for an unresolved or currently held group based on this job. No printing, stock change or physical installation has been performed by the software.</p>`);
}
function reviewHtml(report) {
  const s = report.summary;
  const format = rows => rows.length ? rows.map(row => `${row.fields.id}: ${row.fields.product} | ${row.fields.price} | ${row.holds.length ? 'HELD: ' + row.holds.map(h => `${h.field}: ${h.reason}`).join('; ') : 'ready'}`).join('\n') : '(missing)';
  const skus = [...new Set([...report.previous, ...report.current].map(row => row.fields.sku))];
  const table = skus.map(sku => `<tr><td>${esc(sku)}</td><td>${esc(format(report.previous.filter(row => row.fields.sku === sku)))}</td><td>${esc(format(report.current.filter(row => row.fields.sku === sku)))}</td><td>${esc(report.reviews.filter(r => r.sku === sku).map(r => r.reasons.join('; ')).join('; '))}</td></tr>`).join('');
  return documentHtml('Review Replacement Cards and Floor Scope', `<p>PRIVATE WORK REPORT — contains source records. Share only the approved public payload.</p><p>Catalogue: ${esc(s.catalog)}. Same-catalogue succession is an operator assertion; source IDs do not locate physical labels.</p><p>Add: ${s.addCopies}; replace: ${s.replaceCopies}; withdraw: ${s.withdrawCopies}; ambiguous SKU groups: ${s.ambiguousGroups}; newly changed manual-review groups: ${s.newManualReviewGroups}. Print copies: ${s.printCopies}; proposed removal copies: ${s.removalCopies}.</p><p>${esc(s.message)}</p><p><a href="public/removals.html">Open separate printable old-label removal list</a> · <a href="report.json">Complete private report</a></p>${s.printCopies ? '<p><a href="public/tickets.pdf">Open actual replacement-card proof</a></p><object data="public/tickets.pdf" type="application/pdf">Open the actual PDF above.</object>' : '<p>No ticket PDF exists for this job.</p>'}<h2>Every Previous and Current SKU Group</h2><p>All values are literal. Missing, held and ambiguous goods remain visible. Check every proposed copy and removal before supplying the approval digest to publish.</p><table><thead><tr><th>SKU</th><th>Previous records</th><th>Current records</th><th>Manual review and holds</th></tr></thead><tbody>${table}</tbody></table>`);
}
function csv(rows) {
  return Buffer.from([['id', 'sku', 'product', 'price'], ...rows.map(row => ['id', 'sku', 'product', 'price'].map(key => row.fields[key]))].map(cells => cells.map(value => `"${value.replaceAll('"', '""')}"`).join(',')).join('\n') + '\n');
}
async function privateInventory(dir, prints) {
  // Check the complete stage separately; this view excludes only the self-binding plan and public manifest.
  const shape = privateShape(prints), result = {};
  for (const name of Object.keys(shape).sort()) {
    if (shape[name]) result[name] = await inventory(path.join(dir, name), shape[name]);
    else { const file = path.join(dir, name); result[name] = { identity: identity(await lstat(file)), sha256: sha(await get(file)) }; }
  }
  return result;
}
async function checkPublic(dir, approval, completed = false, pending = false) {
  requireThat(validSha(approval), 'An independently retained approval SHA256 is required');
  // First bound the possible entries before reading even the manifest.
  await safeDirectory(dir);
  const manifestBytes = await get(path.join(dir, 'manifest.json')), manifest = JSON.parse(manifestBytes.toString('utf8'));
  requireThat(manifestBytes.equals(json(manifest)) && sha(manifestBytes) === approval, 'Manifest bytes differ from canonical approval');
  requireThat(manifest.version === 1 && manifest.kind === 'retail-reprints' && Number.isInteger(manifest.printCopies) && manifest.printCopies >= 0 && manifest.printCopies <= 300, 'Invalid reprint manifest');
  const names = pdfNames(manifest.printCopies), shape = shapeOf([...names, 'manifest.json', ...(completed ? ['completed.json'] : []), ...(pending ? ['.completed.json.pending'] : [])]);
  const before = await inventory(dir, shape);
  requireThat(digest(manifest) === approval && eq(Object.keys(manifest.hashes).sort(), names.sort()), 'Approval or manifest file set differs');
  for (const name of names) requireThat(sha(await get(path.join(dir, name), 32 * 1024 * 1024)) === manifest.hashes[name], 'Public bytes differ from approval');
  if (manifest.printCopies) checkPdf(await get(path.join(dir, 'tickets.pdf'), 32 * 1024 * 1024), Math.ceil(manifest.printCopies / 15));
  if (completed) requireThat((await get(path.join(dir, 'completed.json'))).equals(json({ version: 1, approval })), 'Completion marker bytes differ');
  if (pending) requireThat((await get(path.join(dir, '.completed.json.pending'))).equals(json({ version: 1, approval })), 'Pending marker bytes differ');
  requireThat(eq(before, await inventory(dir, shape)), 'Public inventory changed');
  return manifest;
}
async function checkPlan(file, approval) {
  const planBytes = await get(file), plan = JSON.parse(planBytes.toString('utf8')), dir = path.dirname(path.resolve(file));
  requireThat(path.basename(file) === 'plan.json' && eq(Object.keys(plan).sort(), ['approval', 'bindings', 'version']) && plan.version === 1 && plan.approval === approval, 'Invalid plan or approval');
  const b = plan.bindings, prints = b.printCopies;
  requireThat(b.root === dir && b.node === process.version && eq(b.implementation, await sources()), 'Stale plan, implementation or runtime; prepare a fresh job. If the qualified runtime is unavailable, use a qualified full reprint.');
  await inventory(dir, workShape(prints));
  const manifest = await checkPublic(path.join(dir, 'public'), approval);
  requireThat(manifest.privateBindingSha256 === digest(b), 'Private plan binding differs');
  requireThat(eq(b.workIdentity, identity(await lstat(dir))) && eq(b.publicIdentity, identity(await lstat(path.join(dir, 'public')))) && eq(b.privateInventory, await privateInventory(dir, prints)), 'Private stage bytes or identity changed');
  const old = await release(b.previous.dir, b.previous.approval, b.implementation), current = await release(b.current.dir, b.current.approval, b.implementation);
  requireThat(eq(old.snapshot, b.previous.snapshot) && eq(current.snapshot, b.current.snapshot), 'Source release bytes or identity changed');
  const font = await get(b.font.path, 8 * 1024 * 1024);
  requireThat(sha(font) === b.font.sha256 && eq(identity(await lstat(b.font.path)), b.font.identity), 'Original font bytes or identity changed');
  requireThat(eq(await runtime(font), b.runtime), unsupported);
  if (prints) {
    await tickets('verify', '--out', path.join(dir, 'subset-release'), '--approve', b.subsetApproval);
    requireThat((await get(path.join(dir, 'subset-release/tickets.pdf'), 32 * 1024 * 1024)).equals(await get(path.join(dir, 'public/tickets.pdf'), 32 * 1024 * 1024)), 'Subset PDF differs from approved output');
  }
  requireThat(eq(b.implementation, await sources()) && eq(b.privateInventory, await privateInventory(dir, prints)), 'Stage changed during review');
  requireThat(planBytes.equals(await get(file)) && sha(await get(b.font.path, 8 * 1024 * 1024)) === b.font.sha256 && eq(identity(await lstat(b.font.path)), b.font.identity), 'Plan or font changed during review');
  requireThat(eq(b.previous.snapshot, await inventory(b.previous.dir, SOURCE_SHAPE)) && eq(b.current.snapshot, await inventory(b.current.dir, SOURCE_SHAPE)), 'Source changed during review');
  await checkPublic(path.join(dir, 'public'), approval);
  await inventory(dir, workShape(prints));
  return plan;
}
async function prepare(o) {
  requireThat(o['--confirm-same-catalog'] === true && o['--catalog'].trim().length > 0 && o['--catalog'].length <= 120 && !/[\x00-\x1f\x7f]/.test(o['--catalog']), 'Confirm successive full editions of the same catalogue with a short literal label');
  const implementation = await sources();
  const old = await release(path.resolve(o['--previous']), o['--previous-approve'], implementation), current = await release(path.resolve(o['--current']), o['--current-approve'], implementation);
  const fontPath = path.resolve(o['--font']), font = await get(fontPath, 8 * 1024 * 1024), fontIdentity = identity(await lstat(fontPath)), renderer = await runtime(font);
  requireThat(old.manifest.fontSha256 === current.manifest.fontSha256 && sha(font) === current.manifest.fontSha256 && eq(old.proof.geometry, current.proof.geometry) && eq(old.proof.renderer, current.proof.renderer) && eq(renderer, current.proof.renderer), unsupported);
  const report = scopeReport(old, current, o['--catalog']), prints = report.summary.printCopies;
  const dir = await safeDirectory(o['--out'], true), pub = await safeDirectory(path.join(dir, 'public'), true);
  await publishJson(dir, 'report.json', report); await publish(dir, 'review.html', reviewHtml(report));
  let subsetApproval = null;
  if (prints) {
    await publish(dir, 'subset.csv', csv(report.demanded));
    const subset = path.join(dir, 'subset-work');
    await tickets('prepare', '--csv', path.join(dir, 'subset.csv'), '--font', fontPath, '--out', subset);
    await tickets('review', '--plan', path.join(subset, 'plan.json'));
    subsetApproval = (await readJson(path.join(subset, 'plan.json'))).approval;
    await tickets('run', '--plan', path.join(subset, 'plan.json'), '--approve', subsetApproval, '--out', path.join(dir, 'subset-release'));
    const extracted = await release(path.join(dir, 'subset-release'), subsetApproval, implementation);
    requireThat(extracted.report.held === 0 && eq(extracted.report.rows.map(row => row.fields), report.demanded.map(row => row.fields)) && eq(extracted.proof.renderer, renderer), 'Subset renderer changed the demanded input or runtime');
    for (const row of extracted.report.rows) {
      const source = current.report.rows.find(r => r.fields.id === row.fields.id);
      requireThat(eq(row.text, source.text) && eq(row.symbol, source.symbol), 'Subset font, sizing or barcode proof differs from source');
    }
    await publish(pub, 'tickets.pdf', await get(path.join(dir, 'subset-release/tickets.pdf'), 32 * 1024 * 1024));
  }
  await publishJson(pub, 'report.json', report.summary); await publish(pub, 'removals.html', removalsHtml(report));
  const hashes = Object.fromEntries(await Promise.all(pdfNames(prints).map(async name => [name, sha(await get(path.join(pub, name), 32 * 1024 * 1024))])));
  const bindings = {
    root: dir, node: process.version, implementation, printCopies: prints, catalog: o['--catalog'], sameCatalogConfirmed: true,
    previous: { dir: old.dir, approval: old.approval, snapshot: old.snapshot }, current: { dir: current.dir, approval: current.approval, snapshot: current.snapshot },
    font: { path: fontPath, sha256: sha(font), identity: fontIdentity }, runtime: renderer, subsetApproval,
    workIdentity: identity(await lstat(dir)), publicIdentity: identity(await lstat(pub)), privateInventory: await privateInventory(dir, prints),
  };
  const manifest = { version: 1, kind: 'retail-reprints', printCopies: prints, hashes, privateBindingSha256: digest(bindings), previousApproval: old.approval, currentApproval: current.approval, fontSha256: sha(font), geometry: GEOMETRY, runtime: renderer, subsetApproval, summary: report.summary };
  const approval = digest(manifest);
  await publishJson(pub, 'manifest.json', manifest); await publishJson(dir, 'plan.json', { version: 1, approval, bindings });
  await checkPlan(path.join(dir, 'plan.json'), approval);
  console.log(`Private review: ${path.join(dir, 'review.html')}\nActual card proof: ${prints ? path.join(pub, 'tickets.pdf') : 'No PDF produced'}\nApproval SHA256: ${approval}\nApprove the actual card proof and complete floor scope before publication.`);
}
async function publishApproved(o) {
  const file = path.resolve(o['--plan']), approval = o['--approve'];
  const plan = await checkPlan(file, approval), b = plan.bindings, source = path.join(b.root, 'public');
  const entries = await inventory(b.root, workShape(b.printCopies));
  const allPaths = (dir, snapshot) => Object.keys(snapshot).map(name => path.join(dir, name));
  const fence = await holdIdentities([file, b.font.path, ...allPaths(b.root, entries), ...allPaths(b.previous.dir, b.previous.snapshot), ...allPaths(b.current.dir, b.current.snapshot)]);
  let destination, outputFiles;
  try {
    await fence.check();
    const out = await safeDirectory(o['--out'], true); destination = await holdIdentities([out]);
    for (const name of [...pdfNames(b.printCopies), 'manifest.json']) await publish(out, name, await get(path.join(source, name), 32 * 1024 * 1024));
    await checkPlan(file, approval); await fence.check(); await destination.check(); await checkPublic(out, approval);
    const outputSnapshot = await inventory(out, shapeOf([...pdfNames(b.printCopies), 'manifest.json']));
    outputFiles = await holdIdentities(allPaths(out, outputSnapshot));
    await marker(out, approval, async completed => {
      await fence.check(); await destination.check(); await outputFiles.check(); await checkPublic(out, approval, completed, true);
      requireThat(eq(entries, await inventory(b.root, workShape(b.printCopies))), 'Stage changed at completion');
      requireThat(eq(b.previous.snapshot, await inventory(b.previous.dir, SOURCE_SHAPE)) && eq(b.current.snapshot, await inventory(b.current.dir, SOURCE_SHAPE)), 'Source changed at completion');
      requireThat(sha(await get(b.font.path, 8 * 1024 * 1024)) === b.font.sha256 && eq(b.implementation, await sources()), 'Inputs changed at completion');
      const completedSnapshot = await inventory(out, shapeOf([...pdfNames(b.printCopies), 'manifest.json', ...(completed ? ['completed.json'] : []), '.completed.json.pending']));
      delete completedSnapshot['completed.json']; delete completedSnapshot['.completed.json.pending'];
      requireThat(eq(outputSnapshot, completedSnapshot), 'Output identities changed at completion');
      await checkPublic(out, approval, completed, true); await fence.check(); await destination.check(); await outputFiles.check();
    });
    console.log(`Published reviewed subset and floor scope: ${out}`);
  } finally { await fence.close(); if (destination) await destination.close(); if (outputFiles) await outputFiles.close(); }
}
function argumentsFor(args, required, optional = []) {
  const result = {};
  for (let index = 0; index < args.length; index++) {
    const key = args[index]; requireThat([...required, ...optional].includes(key) && !(key in result), `Unknown or duplicate option ${key}`);
    if (key === '--confirm-same-catalog') result[key] = true;
    else { requireThat(args[index + 1] && !args[index + 1].startsWith('--') && args[index + 1].length <= 4096, `Missing or overlong ${key}`); result[key] = args[++index]; }
  }
  for (const key of required) requireThat(result[key], `Missing ${key}`);
  return result;
}
async function main() {
  requireThat(process.versions.node.split('.')[0] === '24', 'Node 24 is required');
  const [command, ...args] = process.argv.slice(2);
  if (command === 'prepare') return prepare(argumentsFor(args, ['--previous', '--previous-approve', '--current', '--current-approve', '--font', '--catalog', '--confirm-same-catalog', '--out']));
  if (command === 'review') { const o = argumentsFor(args, ['--plan']), p = await readJson(o['--plan']); await checkPlan(o['--plan'], p.approval); console.log(`Private review: ${path.join(path.dirname(path.resolve(o['--plan'])), 'review.html')}\nApproval SHA256: ${p.approval}`); return; }
  if (command === 'publish') return publishApproved(argumentsFor(args, ['--plan', '--approve', '--out']));
  if (command === 'verify') { const o = argumentsFor(args, ['--out', '--approve']); await checkPublic(path.resolve(o['--out']), o['--approve'], true); console.log('Approved replacement bytes and exact inventory verified. No physical action or hardware scan performed.'); return; }
  throw Error('Use prepare, review, publish or verify; see docs/RETAIL_REPRINTS.md');
}
const timer = setTimeout(() => { console.error('retail:reprints: Exceeded 10 minutes; retain provenance and use fresh output'); process.exit(1); }, 600000); timer.unref();
main().catch(error => { console.error(`retail:reprints: ${error.message}`); process.exitCode = 1; });
