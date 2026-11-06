#!/usr/bin/env node
import { chromium } from 'playwright';
import path from 'node:path';
import { opendir, open, link, unlink, lstat } from 'node:fs/promises';
import { sha, requireThat, DataHold } from '../dataMerge/core.mjs';
import { readBounded, safeDirectory, publish, publishJson } from '../dataMerge/files.mjs';
import { createRenderer } from '../dataMerge/render.mjs';
import { encode } from './code128.mjs';
import { checkPdf } from './pdf.mjs';
import { parseCsv } from './csv.mjs';
const root = path.resolve(import.meta.dirname, '../..');
const names = ['tickets.pdf', 'report.json', 'proof.json', 'review.html'];
const publicNames = [...names, 'manifest.json'];
const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino;
async function checkInventory(dir, completed = false) {
    await safeDirectory(dir);
    const expected = new Set(completed ? [...publicNames, 'completed.json'] : publicNames);
    const entries = await opendir(dir, { bufferSize: 4 });
    let count = 0;
    for await (const entry of entries) {
        count++;
        requireThat(count <= expected.size && expected.has(entry.name), 'Unexpected directory inventory');
        const stat = await lstat(path.join(dir, entry.name));
        requireThat(stat.isFile() && !stat.isSymbolicLink(), 'Invalid directory inventory');
    }
    requireThat(count === expected.size, 'Missing directory inventory');
}
async function publishMarker(dir, approval) {
    const directory = await lstat(dir), temp = path.join(dir, '.completed.json.pending'), marker = path.join(dir, 'completed.json');
    const handle = await open(temp, 'wx', 0o600);
    let owned, linked = false, pending = true;
    try {
        owned = await handle.stat();
        await handle.writeFile(json({ version: 1, approval }));
        await handle.sync();
        await link(temp, marker);
        linked = true;
        const currentDir = await lstat(dir), currentTemp = await lstat(temp);
        requireThat(currentDir.isDirectory() && sameFile(directory, currentDir) && sameFile(owned, currentTemp), 'Publication directory changed');
        await unlink(temp);
        pending = false;
        await checkCompleted(dir, approval);
        await handle.close();
    } catch (error) {
        if (linked) {
            try {
                const currentDir = await lstat(dir), currentMarker = await lstat(marker);
                if (currentDir.isDirectory() && sameFile(directory, currentDir) && currentMarker.isFile() && sameFile(owned, currentMarker))
                    await unlink(marker);
            } catch { /* A missing or replaced marker is not ours to withdraw. */ }
        }
        throw error;
    } finally {
        if (pending) {
            try {
                const currentDir = await lstat(dir), currentTemp = await lstat(temp);
                if (owned && currentDir.isDirectory() && sameFile(directory, currentDir) && sameFile(owned, currentTemp)) await unlink(temp);
            } catch { /* The temporary link may already be gone. */ }
        }
        // Keep the inode live until cleanup so a replacement cannot reuse its identity.
        try { await handle.close(); } catch { /* The checked close or earlier failure is already reported. */ }
    }
}
const json = x => Buffer.from(JSON.stringify(x, null, 2) + '\n');
const esc = x => x.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const get = async (file, cap = 32 * 1024 * 1024) => { await safeDirectory(path.dirname(path.resolve(file))); return readBounded(file, cap); };
const readJson = async (file) => JSON.parse((await get(file, 16 * 1024 * 1024)).toString('utf8'));
const sourceFiles = async () => {
    const local = ['cli.mjs', 'code128.mjs', 'csv.mjs', 'pdf.mjs', 'pdfSyntax.mjs', 'LICENSE-JSBARCODE.txt'].map(x => `scripts/retailTickets/${x}`);
    return [...local, 'scripts/dataMerge/core.mjs', 'scripts/dataMerge/font.mjs', 'scripts/dataMerge/shaping.mjs', 'scripts/dataMerge/render.mjs', 'scripts/dataMerge/files.mjs', 'package-lock.json'];
};
const sourceDigests = async () => Object.fromEntries(await Promise.all((await sourceFiles()).map(async (p) => [p, sha(await get(path.join(root, p), 16 * 1024 * 1024))])));
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const proofHash = manifest => sha(json(manifest));
const argumentsFor = (args, required, optional = []) => {
    const v = {};
    for (let i = 0; i < args.length; i++) {
        const k = args[i];
        requireThat(k.startsWith('--') && [...required, ...optional].includes(k) && !(k in v), `Unknown or duplicate option ${k}`);
        if (k === '--allow-held')
            v[k] = true;
        else {
            requireThat(args[i + 1] && !args[i + 1].startsWith('--'), `Missing value for ${k}`);
            v[k] = args[++i];
        }
    }
    for (const k of required)
        requireThat(v[k], `Missing ${k}`);
    return v;
};
const slotDefs = { product: { x: 12.8, y: 12.8, width: 214.4, height: 37.333333, fontSize: 14.666667, padding: 0 }, price: { x: 12.8, y: 48, width: 214.4, height: 53.333333, fontSize: 29.333333, padding: 0 }, sku: { x: 12.8, y: 165.333333, width: 214.4, height: 24, fontSize: 13.333333, padding: 0 } };
const flags = ['--disable-background-networking', '--disable-component-update', '--disable-default-apps'];
async function renderPdf(rows, font) {
    const family = 'TicketFace';
    const pages = [];
    for (let start = 0; start < rows.length; start += 15) {
        let svg = '<svg xmlns="http://www.w3.org/2000/svg" width="612pt" height="792pt" viewBox="0 0 612 792"><rect width="612" height="792" fill="white"/><path d="M36 18h72 M36 15v6 M108 15v6" fill="none" stroke="black" stroke-width="0.5"/>';
        for (let j = 0; j < 15 && start + j < rows.length; j++) {
            const row = rows[start + j], x = 36 + (j % 3) * 180, y = 36 + Math.floor(j / 3) * 144;
            svg += `<rect x="${x}" y="${y}" width="180" height="144" fill="none" stroke="#aaa" stroke-width="0.25"/>`;
            for (const key of ['product', 'price', 'sku']) {
                const p = row.text[key].origin;
                svg += `<text x="${x + p.x * .75}" y="${y + p.y * .75}" data-slot="${key}" data-x="${x}" data-y="${y}" font-family="${family}" font-size="${slotDefs[key].fontSize * .75}" xml:space="preserve">${esc(row.fields[key])}</text>`;
            }
            let cursor = x + 19.2;
            for (const [i, w] of row.symbol.widths.entries()) {
                if (i % 2 === 0)
                    svg += `<rect x="${cursor.toFixed(4)}" y="${y + 84}" width="${(w * .96).toFixed(4)}" height="36" fill="black"/>`;
                cursor += w * .96;
            }
        }
        pages.push(svg + '</svg>');
    }
    const html = `<!doctype html><style>@font-face{font-family:${family};src:url(data:font/ttf;base64,${font.toString('base64')}) format('truetype')}@page{size:612pt 792pt;margin:0}html,body{margin:0;padding:0}svg{display:block;break-after:page}svg:last-child{break-after:auto}</style>${pages.join('')}`;
    const browser = await chromium.launch({ args: flags });
    try {
        const ctx = await browser.newContext({ offline: true, serviceWorkers: 'block' });
        await ctx.route('**/*', r => r.abort());
        const page = await ctx.newPage();
        await page.setContent(html, { timeout: 15000 });
        await page.evaluate(async () => {
            await document.fonts.ready;
            const slots = { product: [9.6, 9.6, 160.8, 28], price: [9.6, 36, 160.8, 40], sku: [9.6, 124, 160.8, 18] };
            for (const node of document.querySelectorAll('text[data-slot]')) {
                const [sx, sy, w, h] = slots[node.dataset.slot], box = node.getBBox(), x = Number(node.dataset.x), y = Number(node.dataset.y);
                if (box.x < x + sx - 0.01 || box.y < y + sy - 0.01 || box.x + box.width > x + sx + w + 0.01 || box.y + box.height > y + sy + h + 0.01)
                    throw Error(`Final ${node.dataset.slot} exceeds its slot`);
            }
        });
        const cdp = await ctx.newCDPSession(page);
        await cdp.send('DOM.enable');
        await cdp.send('CSS.enable');
        const { root: dom } = await cdp.send('DOM.getDocument');
        const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: dom.nodeId, selector: 'text[data-slot]' });
        requireThat(nodeIds.length === rows.length * 3, 'Final text node count mismatch');
        for (const nodeId of nodeIds) {
            const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
            requireThat(fonts.length === 1 && fonts[0].isCustomFont && fonts[0].glyphCount > 0, 'Final text used font fallback');
        }
        return await page.pdf({ format: 'Letter', printBackground: true, preferCSSPageSize: true, timeout: 30000 });
    }
    finally {
        await browser.close();
    }
}
async function prepare(o) {
    const csvPath = path.resolve(o['--csv']), fontPath = path.resolve(o['--font']);
    const [csv, font, source] = await Promise.all([get(csvPath, 1024 * 1024), get(fontPath, 8 * 1024 * 1024), sourceDigests()]);
    const parsed = parseCsv(csv), headers = parsed.shift();
    requireThat(eq(headers, ['id', 'sku', 'product', 'price']), 'CSV headers must be exactly id,sku,product,price in that order');
    requireThat(parsed.length <= 300, 'CSV exceeds 300 rows');
    requireThat(parsed.every(cells => cells.length === 4), 'Malformed CSV: every row must have four columns');
    const rows = parsed.map((cells, i) => ({ row: i + 1, fields: Object.fromEntries(headers.map((h, j) => [h, cells[j]])), holds: [] }));
    const ids = new Map(), skus = new Map();
    for (const r of rows) {
        const { id, sku, product, price } = r.fields;
        const key = id.normalize('NFKC').toLowerCase();
        ids.set(key, (ids.get(key) || 0) + 1);
        if (!skus.has(sku))
            skus.set(sku, new Set());
        skus.get(sku).add(JSON.stringify([product, price]));
    }
    const renderer = await createRenderer(font);
    try {
        for (const r of rows) {
            const { id, sku } = r.fields;
            if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(id) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(id))
                r.holds.push({ field: 'id', reason: 'unsafe-id' });
            if (ids.get(id.normalize('NFKC').toLowerCase()) > 1)
                r.holds.push({ field: 'id', reason: 'duplicate-id' });
            if (skus.get(sku).size > 1)
                r.holds.push({ field: 'sku', reason: 'conflicting-product-or-price' });
            if (!/^[\x20-\x7e]{1,10}$/.test(sku) || sku.trim() !== sku || /[\\/]/.test(sku))
                r.holds.push({ field: 'sku', reason: 'SKU must be 1–10 printable ASCII characters, without outer whitespace or slash' });
            else
                r.symbol = encode(sku);
            r.text = {};
            for (const key of ['product', 'price', 'sku']) {
                const value = r.fields[key];
                if (!value.trim()) {
                    r.holds.push({ field: key, reason: 'blank-required' });
                    continue;
                }
                if (value.length > 256) {
                    r.holds.push({ field: key, reason: 'field exceeds 256 characters' });
                    continue;
                }
                try {
                    const result = await renderer.field(value, slotDefs[key]);
                    r.text[key] = result.proof;
                }
                catch (e) {
                    if (e instanceof DataHold)
                        r.holds.push({ field: key, reason: e.message });
                    else
                        throw e;
                }
            }
        }
        const admitted = rows.filter(r => !r.holds.length), held = rows.filter(r => r.holds.length);
        admitted.forEach((r, i) => { r.page = Math.floor(i / 15) + 1; r.cell = i % 15 + 1; r.rectangle = { x: 36 + (i % 3) * 180, y: 36 + Math.floor((i % 15) / 3) * 144, width: 180, height: 144 }; });
        const report = { version: 1, edition: held.length ? 'eligible-only' : 'complete', rowCount: rows.length, admitted: admitted.length, held: held.length, pages: Math.ceil(admitted.length / 15), rows };
        const out = await safeDirectory(o['--out'], true);
        await safeDirectory(path.join(out, 'public'), true);
        await publishJson(path.join(out, 'public'), 'report.json', report);
        if (!admitted.length || (held.length && !o['--allow-held'])) {
            throw Error(`Held ${held.length} row(s); no PDF or approval was created. See ${path.join(out, 'public', 'report.json')}`);
        }
        const pdf = await renderPdf(admitted, font);
        checkPdf(pdf, Math.ceil(admitted.length / 15));
        const proof = { version: 1, geometry: { page: [612, 792], margin: 36, cell: [180, 144], columns: 3, rows: 5, xDimension: 0.96, quietModules: 10, barHeight: 36, barY: 84 }, renderer: renderer.identity, barcode: 'ordinary Code 128 B', scanner: 'Not run by this production job', sourceCsvSha256: sha(csv), fontSha256: sha(font), rows: admitted.map(r => ({ row: r.row, page: r.page, cell: r.cell, sku: r.fields.sku, price: r.fields.price, symbol: r.symbol, text: r.text })) };
        const table = rows.map(r => {
            const location = r.holds.length ? `Held: ${r.holds.map(h => `${h.field}: ${h.reason}`).join('; ')}` : `Page ${r.page}, cell ${r.cell}`;
            return `<tr>${[r.row, r.fields.id, r.fields.sku, r.fields.product, r.fields.price, location].map(v => `<td>${esc(String(v))}</td>`).join('')}</tr>`;
        }).join('');
        const review = Buffer.from(`<!doctype html><meta charset="utf-8"><title>Ticket review</title><style>body{font-family:system-ui;margin:2em}.table-scroll{overflow-x:auto}table{border-collapse:collapse;min-width:60rem}td,th{border:1px solid #888;padding:.3em;text-align:left;white-space:pre-wrap}td:nth-child(4),td:nth-child(6){overflow-wrap:anywhere}td:nth-child(1),td:nth-child(2),td:nth-child(3),td:nth-child(5){white-space:pre}</style><h1>Review prepared tickets</h1><p>Edition: ${report.edition}. Admitted: ${report.admitted}. Held: ${report.held}. Pages: ${report.pages}.</p><p>Review every card and every held row before approval. Print US Letter at Actual Size / 100%; disable fit, scaling, headers and footers. Measure the line in the top margin: it must be exactly 1 inch (25.4 mm).</p><p><a href="report.json">Full report</a> · <a href="proof.json">Geometry and proof</a> · <a href="tickets.pdf">Open actual prepared PDF</a></p><object data="tickets.pdf" type="application/pdf" width="100%" height="900">Open the PDF link above.</object><h2>All source rows</h2><p>Scroll horizontally to see the full table.</p><div class="table-scroll" role="region" aria-label="All source rows" tabindex="0"><table><thead><tr><th>Row</th><th>ID</th><th>SKU</th><th>Product</th><th>Price</th><th>Page and cell or hold reasons</th></tr></thead><tbody>${table}</tbody></table></div>`);
        const pub = path.join(out, 'public');
        await publish(pub, 'tickets.pdf', pdf);
        await publishJson(pub, 'proof.json', proof);
        await publish(pub, 'review.html', review);
        const hashes = Object.fromEntries(await Promise.all(names.map(async (n) => [n, sha(await get(path.join(pub, n)))])));
        const manifest = { version: 1, hashes, sourceCsvSha256: sha(csv), fontSha256: sha(font), implementation: source, node: process.version };
        const approval = proofHash(manifest);
        await publishJson(pub, 'manifest.json', manifest);
        await checkInventory(pub);
        const plan = { version: 1, csvPath, fontPath, approval, manifest };
        await publishJson(out, 'plan.json', plan);
        requireThat(eq(source, await sourceDigests()) && sha(await get(csvPath, 1024 * 1024)) === sha(csv) && sha(await get(fontPath, 8 * 1024 * 1024)) === sha(font), 'Source changed during preparation; discard this preparation');
        await checkInventory(pub);
        console.log(`Review ${path.join(pub, 'review.html')} and ${path.join(pub, 'report.json')}\nApproval SHA256: ${approval}\nPlan: ${path.join(out, 'plan.json')}`);
    }
    finally {
        await renderer.close();
    }
}
async function checkPublic(dir, approval, completed = false) {
    await checkInventory(dir, completed);
    requireThat(/^[a-f0-9]{64}$/.test(approval), 'A SHA256 approval is required');
    const manifest = await readJson(path.join(dir, 'manifest.json'));
    requireThat(proofHash(manifest) === approval, 'Approval does not match manifest');
    requireThat(eq(Object.keys(manifest.hashes).sort(), [...names].sort()), 'Invalid manifest file set');
    for (const n of names)
        requireThat(sha(await get(path.join(dir, n))) === manifest.hashes[n], `${n} does not match approved bytes`);
    const report = await readJson(path.join(dir, 'report.json'));
    checkPdf(await get(path.join(dir, 'tickets.pdf')), report.pages);
    await checkInventory(dir, completed);
    return manifest;
}
async function checkCompleted(dir, approval) {
    await checkPublic(dir, approval, true);
    const done = await readJson(path.join(dir, 'completed.json'));
    requireThat(done.version === 1 && done.approval === approval, 'Missing or incorrect completion marker');
    await checkInventory(dir, true);
}
async function checkPlan(file, approval) {
    const plan = await readJson(file);
    requireThat(plan.version === 1 && plan.approval === approval, 'Plan approval mismatch');
    const manifest = await checkPublic(path.join(path.dirname(file), 'public'), approval);
    requireThat(eq(manifest, plan.manifest), 'Plan and public manifest differ');
    requireThat(process.version === manifest.node && eq(await sourceDigests(), manifest.implementation), 'Implementation or Node version changed');
    requireThat(sha(await get(plan.csvPath, 1024 * 1024)) === manifest.sourceCsvSha256 && sha(await get(plan.fontPath, 8 * 1024 * 1024)) === manifest.fontSha256, 'Original CSV or font changed');
    await checkInventory(path.join(path.dirname(file), 'public'));
    return plan;
}
async function main() {
    requireThat(process.versions.node.split('.')[0] === '24', 'Node 24 is required');
    const [cmd, ...args] = process.argv.slice(2);
    if (cmd === 'prepare')
        return prepare(argumentsFor(args, ['--csv', '--font', '--out'], ['--allow-held']));
    if (cmd === 'review') {
        const o = argumentsFor(args, ['--plan']);
        const p = await readJson(o['--plan']);
        await checkPlan(path.resolve(o['--plan']), p.approval);
        console.log(`Review ${path.resolve(path.dirname(o['--plan']), 'public/review.html')}\nApproval SHA256: ${p.approval}`);
        return;
    }
    if (cmd === 'run') {
        const o = argumentsFor(args, ['--plan', '--approve', '--out']), planPath = path.resolve(o['--plan']), approval = o['--approve'];
        await checkPlan(planPath, approval);
        const out = await safeDirectory(o['--out'], true);
        const source = path.join(path.dirname(planPath), 'public');
        for (const n of publicNames)
            await publish(out, n, await get(path.join(source, n)));
        await checkPlan(planPath, approval);
        await checkPublic(out, approval);
        await publishMarker(out, approval);
        console.log(`Published approved bytes to ${out}`);
        return;
    }
    if (cmd === 'verify') {
        const o = argumentsFor(args, ['--out', '--approve']);
        const dir = await safeDirectory(o['--out']);
        await checkCompleted(dir, o['--approve']);
        console.log('Approved PDF and report bytes verified; no barcode scanner was run.');
        return;
    }
    throw Error('Use prepare, review, run, or verify; see docs/RETAIL_TICKETS.md');
}
const timeout = setTimeout(() => { console.error('Job exceeded 10 minutes'); process.exit(1); }, 600000);
timeout.unref();
main().catch(e => { console.error(`retail:tickets: ${e.message}`); process.exitCode = 1; });
