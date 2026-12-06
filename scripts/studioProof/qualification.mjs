/** Browser and real-corpus receipts stay in the caller's external qualification directory. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, cp, lstat, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { COPY } from './copy.ts';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';

const [evidenceArg, inputsArg, baselineArg] = process.argv.slice(2);
assert.ok(evidenceArg && inputsArg && baselineArg, 'Usage: node scripts/studioProof/qualification.mjs EXTERNAL_EVIDENCE_DIR INDEPENDENT_INPUTS_ROOT FROZEN_V1_PROOF_ROOT');
const evidence = resolve(evidenceArg), inputs = resolve(inputsArg);
assert.ok(!evidence.startsWith(process.cwd() + '/'), 'Evidence must be outside the checkout');
const root = await mkdtemp(join(evidence, 'browser-'));
const originals = join(inputs, 'logo', 'photos'), proof = join(root, 'proof-real'), collection = join(root, 'collection');
const expected = JSON.parse(await readFile(join(inputs, 'review', 'expected-decisions.json'), 'utf8')).records;
const receipts = [], requests = [], errors = [];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function diskInventory(directory, prefix = '') {
  const entries = [];
  for (const name of (await readdir(directory)).sort()) {
    const path = join(directory, name), info = await lstat(path);
    assert.ok(!info.isSymbolicLink());
    if (info.isDirectory()) entries.push(...await diskInventory(path, prefix + name + '/'));
    else entries.push({ path: prefix + name, bytes: info.size, allocatedBytes: info.blocks * 512, sha256: hash(await readFile(path)) });
  }
  return entries;
}
const baseline = resolve(baselineArg);
const beforeInventory = await diskInventory(baseline);
const beforeRecords = JSON.parse(await readFile(join(baseline, 'private-records.json'), 'utf8'));
assert.equal(beforeRecords.schemaVersion, 1);
async function command(name, args, expectedExit = 0, pattern) {
  const startedAt = new Date().toISOString(), start = performance.now();
  const result = spawnSync(process.execPath, [resolve('node_modules/vite-node/vite-node.mjs'), '--script', resolve('scripts/studioProof/cli.ts'), ...args],
    { encoding: 'utf8', timeout: 240000, maxBuffer: 2 * 1024 ** 2, shell: false });
  receipts.push({ name, args, startedAt, seconds: (performance.now() - start) / 1000, status: result.status,
    stdout: result.stdout, stderr: result.stderr, error: result.error?.message });
  await writeFile(join(root, 'commands.json'), JSON.stringify(receipts, null, 2));
  assert.equal(result.status, expectedExit, name + ': ' + result.stdout + result.stderr);
  if (pattern) assert.match(result.stdout + result.stderr, pattern);
  console.log(name + ': exit ' + result.status);
}
await command('prepare-real-24', ['prepare', '--input', originals, '--out', proof]);
const records = JSON.parse(await readFile(join(proof, 'private-records.json'), 'utf8'));
assert.equal(records.items.length, 24);
assert.equal(records.schemaVersion, 2);
assert.deepEqual(records.items, beforeRecords.items, 'Every source and encoded lossless proxy must retain its exact identity');
assert.deepEqual(await readdir(join(proof, 'client')), ['index.html']);
const html = await readFile(join(proof, 'client', 'index.html'), 'utf8');
assert.ok(!html.includes(originals) && !html.includes(proof) && !html.includes('file:///'));
assert.ok(html.includes('img-src data:; connect-src &#39;none&#39;'));
const embedded = [...html.matchAll(/data:image\/png;base64,([A-Za-z0-9+/=]+)/gu)];
assert.equal(embedded.length, 24);
for (const item of records.items) {
  assert.equal(item.sourceSha256, hash(await readFile(join(originals, item.name))));
  assert.ok(item.previewWidth < item.width && item.previewHeight < item.height);
  const oldPreview = await readFile(join(baseline, 'client', 'previews', item.id + '.png'));
  const newPreview = await readFile(join(proof, 'private-previews', item.id + '.png'));
  assert.deepEqual(newPreview, oldPreview);
  assert.deepEqual(Buffer.from(embedded[records.items.indexOf(item)][1], 'base64'), oldPreview);
  assert.ok(!html.includes(item.sourceSha256));
}
const afterInventory = await diskInventory(proof);
const total = entries => entries.reduce((sum, entry) => sum + entry.bytes, 0);
const beforeShared = beforeInventory.filter(entry => entry.path.startsWith('client/'));
const afterShared = afterInventory.filter(entry => entry.path.startsWith('client/'));
const sizeReceipt = { inputBytes: records.items.reduce((sum, item) => sum + item.sourceBytes, 0),
  beforeSharedBytes: total(beforeShared), afterSharedBytes: total(afterShared), savedSharedBytes: total(beforeShared) - total(afterShared),
  beforeProofBytes: total(beforeInventory), afterProofBytes: total(afterInventory), beforeInventory, afterInventory,
  exactInputAndProxyByteParity: true, proxyCount: 24, privateEvidenceRetained: true };
await writeFile(join(root, 'size-and-byte-parity.json'), JSON.stringify(sizeReceipt, null, 2));
await command('verify-compact-proof', ['verify', '--proof', proof, '--input', originals]);
await command('frozen-v1-explicitly-refused', ['verify', '--proof', baseline, '--input', originals], 1, /unsupported-pre-release-proof-format/u);
const pin = JSON.parse(await readFile(resolve('node_modules/playwright-core/browsers.json'), 'utf8')).browsers.find(row => row.name === 'chromium');
const browser = await chromium.launch(headlessLaunchOptions({ channel: 'chromium' }));
assert.equal(browser.version(), pin.browserVersion);
const browserIdentity = { version: browser.version(), revision: pin.revision, executable: chromium.executablePath(), channel: 'chromium' };
const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } });
context.on('request', request => { if (!/^(file:|data:|blob:)/u.test(request.url())) requests.push(request.url()); });
await context.route(/^(https?|wss?):/u, route => route.abort());
let page = await context.newPage();
page.on('pageerror', error => errors.push(error.message));
const proofUrl = pathToFileURL(join(proof, 'client', 'index.html')).href;
await page.goto(proofUrl);
await page.locator('article').last().waitFor();
assert.equal(await page.locator('article').count(), 24);
assert.equal(await page.locator('input[value="undecided"]:checked').count(), 24);
await page.locator('article img').first().evaluate(image => image.decode());
const initialLoadedPreviews = await page.locator('article img').evaluateAll(images => images.filter(image => image.complete && image.naturalWidth > 0).length);
assert.ok(initialLoadedPreviews > 0 && initialLoadedPreviews < 24, 'Offscreen previews must remain lazy at normal entry');
for (const [index, item] of records.items.entries()) {
  const image = page.locator('article img').nth(index);
  await image.scrollIntoViewIfNeeded();
  await image.evaluate(element => element.decode());
  assert.deepEqual(await image.evaluate(element => [element.naturalWidth, element.naturalHeight]), [item.previewWidth, item.previewHeight]);
}
await page.evaluate(() => window.scrollTo(0, 0));
await page.screenshot({ path: join(root, 'desktop-initial.png'), fullPage: true });
await page.getByLabel(COPY.filter, { exact: true }).selectOption('undecided');
const firstCard = page.locator('article').first();
await firstCard.getByRole('radio', { name: COPY.revise, exact: true }).check();
assert.equal(await firstCard.isVisible(), true);
await firstCard.getByRole('textbox').fill('Note remains editable after choosing Needs changes.');
assert.equal(await firstCard.locator('.retained').isVisible(), true);
await page.getByRole('button', { name: COPY.refresh, exact: true }).click();
assert.equal(await firstCard.isVisible(), false);
await page.getByLabel(COPY.filter, { exact: true }).selectOption('all');
assert.equal(await firstCard.getByRole('textbox').inputValue(), 'Note remains editable after choosing Needs changes.');
await firstCard.getByRole('radio', { name: COPY.undecided, exact: true }).check();
await page.locator('article').first().getByRole('button', { name: new RegExp(COPY.zoom, 'u') }).click();
await page.locator('dialog').waitFor({ state: 'visible' });
await page.screenshot({ path: join(root, 'zoom.png') });
await page.getByRole('button', { name: COPY.close, exact: true }).press('Escape');
await page.locator('dialog').waitFor({ state: 'hidden' });
for (const item of records.items) {
  const fixture = expected.find(row => row.sourceFile.endsWith('/' + item.name));
  assert.ok(fixture, item.name);
  const card = page.locator(`article[data-id="${item.id}"]`);
  const decision = fixture.decision === 'pending' ? 'undecided' : fixture.decision;
  if (item === records.items[0]) await card.getByRole('radio', { name: COPY.undecided, exact: true }).press('ArrowRight');
  else await card.getByRole('radio', { name: COPY[decision], exact: true }).check();
  await card.getByRole('textbox').fill(fixture.comment);
}
await page.getByLabel(COPY.filter, { exact: true }).selectOption('undecided');
assert.equal(await page.locator('article:visible').count(), 6);
await page.getByLabel(COPY.filter, { exact: true }).selectOption('revise');
assert.equal(await page.locator('article:visible').count(), 6);
await page.getByLabel(COPY.filter, { exact: true }).selectOption('all');
const noteItem = records.items.find(item => item.name === 'sku-006.jpg');
assert.equal(await page.locator(`article[data-id="${noteItem.id}"] textarea`).inputValue(), expected.find(row => row.id === 'sku-006').comment);
await page.setViewportSize({ width: 375, height: 812 });
await page.evaluate(() => window.scrollTo(0, 0));
assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
await page.screenshot({ path: join(root, 'mobile-review.png'), fullPage: true });
await page.screenshot({ path: join(root, 'mobile-header.png') });
await page.locator('article').first().scrollIntoViewIfNeeded();
await page.screenshot({ path: join(root, 'mobile-card.png') });
await page.locator('article').last().scrollIntoViewIfNeeded();
const footerDownload = page.getByRole('button', { name: COPY.downloadCheckpoint, exact: true });
assert.equal(await footerDownload.isVisible(), true);
const footerBox = await footerDownload.boundingBox();
assert.ok(footerBox && footerBox.y + footerBox.height <= 812);
await page.screenshot({ path: join(root, 'mobile-last-photo.png') });
await page.setViewportSize({ width: 320, height: 568 });
const lastCard = page.locator('article').last();
await lastCard.getByRole('radio', { name: COPY.approve, exact: true }).check();
await lastCard.getByRole('radio', { name: COPY.approve, exact: true }).press('Tab');
assert.equal(await lastCard.getByRole('textbox').evaluate(element => element === document.activeElement), true);
const noteBox = await lastCard.getByRole('textbox').boundingBox();
const barBox = await page.locator('.save-bar').boundingBox();
assert.ok(noteBox && barBox && noteBox.y >= 0 && noteBox.y + noteBox.height <= barBox.y, 'Keyboard note must clear the fixed save bar');
await page.screenshot({ path: join(root, 'keyboard-note-clearance-320.png') });
await lastCard.getByRole('radio', { name: COPY.undecided, exact: true }).check();
await page.setViewportSize({ width: 1440, height: 1000 });
const downloadPromise = page.waitForEvent('download');
await page.getByRole('button', { name: COPY.download, exact: true }).click();
const download = await downloadPromise, returnPath = join(root, 'returned.json');
await download.saveAs(returnPath);
assert.equal(await page.locator('#save-status').textContent(), COPY.requested);
const returned = JSON.parse(await readFile(returnPath, 'utf8'));
for (const state of ['approve', 'revise', 'reject', 'undecided']) assert.equal(returned.items.filter(row => row.decision === state).length, 6);
await page.screenshot({ path: join(root, 'desktop-decisions.png') });
await page.close();
page = await context.newPage();
page.on('pageerror', error => errors.push(error.message));
await page.goto(proofUrl);
await page.locator('article').last().waitFor();
await page.getByLabel(COPY.load, { exact: true }).setInputFiles(returnPath);
await page.locator('#save-status').filter({ hasText: COPY.loaded }).waitFor();
assert.equal(await page.locator('input[value="approve"]:checked').count(), 6);
assert.equal(await page.locator(`article[data-id="${noteItem.id}"] textarea`).inputValue(), expected.find(row => row.id === 'sku-006').comment);
const wrongReturn = join(root, 'wrong-edition.json');
await writeFile(wrongReturn, JSON.stringify({ ...returned, edition: '0'.repeat(64) }));
await page.getByLabel(COPY.load, { exact: true }).setInputFiles(wrongReturn);
await page.locator('#save-status').filter({ hasText: COPY.invalid }).waitFor();
assert.equal(await page.locator('input[value="approve"]:checked').count(), 6);
await page.screenshot({ path: join(root, 'wrong-return-held.png') });
const imageBindings = (await page.locator('article img').evaluateAll(images => images.map(image => image.getAttribute('src')))).map(hash);
for (const key of ['image', 'src', 'path', 'previewPath', '__proto__']) {
  const poisoned = structuredClone(returned), path = join(root, 'poisoned-' + key + '.json');
  Object.defineProperty(poisoned.items[0], key, { value: 'file:///private/secret.png', enumerable: true });
  await writeFile(path, JSON.stringify(poisoned));
  await page.getByLabel(COPY.load, { exact: true }).setInputFiles(path);
  await page.locator('#save-status').filter({ hasText: COPY.invalid }).waitFor();
  assert.equal(await page.locator('input[value="approve"]:checked').count(), 6);
  assert.deepEqual((await page.locator('article img').evaluateAll(images => images.map(image => image.getAttribute('src')))).map(hash), imageBindings);
}
await command('collect-downloaded-return', ['collect', '--proof', proof, '--decisions', returnPath, '--input', originals, '--out', collection]);
await command('verify-collected-originals', ['verify', '--proof', proof, '--input', originals, '--collection', collection]);
const report = JSON.parse(await readFile(join(collection, 'operator-report.json'), 'utf8'));
assert.deepEqual(report.counts, { undecided: 6, approve: 6, revise: 6, reject: 6 });
assert.equal((await readdir(join(collection, 'approved'))).length, 6);
for (const row of report.items) {
  const fixture = expected.find(item => item.sourceFile.endsWith('/' + row.sourceName));
  assert.equal(row.note, fixture.comment);
  if (row.approvedFile) assert.equal(hash(await readFile(join(collection, row.approvedFile))), row.sourceSha256);
}
await command('frozen-v1-collect-explicitly-refused', ['collect', '--proof', baseline, '--decisions', returnPath, '--input', originals, '--out', join(root, 'legacy-out')], 1, /unsupported-pre-release-proof-format/u);

// Copy only the public HTML: private previews and the original proof location are unavailable here.
const portable = join(root, 'portable-share'); await mkdir(portable);
await copyFile(join(proof, 'client', 'index.html'), join(portable, 'index.html'));
const offlineContext = await browser.newContext({ acceptDownloads: true, offline: true, viewport: { width: 1440, height: 1000 } });
offlineContext.on('request', request => { if (!/^(file:|data:|blob:)/u.test(request.url())) requests.push(request.url()); });
const portablePage = await offlineContext.newPage(); portablePage.on('pageerror', error => errors.push(error.message));
await portablePage.goto(pathToFileURL(join(portable, 'index.html')).href);
await portablePage.locator('article').last().waitFor();
await portablePage.getByLabel(COPY.load, { exact: true }).setInputFiles(returnPath);
await portablePage.locator('#save-status').filter({ hasText: COPY.loaded }).waitFor();
for (const [index, item] of records.items.entries()) {
  const card = portablePage.locator('article').nth(index);
  await card.getByRole('radio', { name: COPY.approve, exact: true }).check();
  await card.locator('img').evaluate(image => image.decode());
  assert.deepEqual(await card.locator('img').evaluate(image => [image.naturalWidth, image.naturalHeight]), [item.previewWidth, item.previewHeight]);
}
const allDownloadPromise = portablePage.waitForEvent('download');
await portablePage.getByRole('button', { name: COPY.download, exact: true }).click();
const allReturnPath = join(root, 'all-approved-return.json');
await (await allDownloadPromise).saveAs(allReturnPath);
const allReturn = JSON.parse(await readFile(allReturnPath, 'utf8'));
assert.equal(allReturn.items.filter(item => item.decision === 'approve').length, 24);
assert.deepEqual(allReturn.items.map(item => item.note), returned.items.map(item => item.note));
await portablePage.screenshot({ path: join(root, 'portable-all-approved.png') });
await offlineContext.close();
const allCollection = join(root, 'all-approved-collection');
await command('collect-all-24-downloaded', ['collect', '--proof', proof, '--decisions', allReturnPath, '--input', originals, '--out', allCollection]);
await command('verify-all-24-originals', ['verify', '--proof', proof, '--input', originals, '--collection', allCollection]);
const allReport = JSON.parse(await readFile(join(allCollection, 'operator-report.json'), 'utf8'));
assert.equal((await readdir(join(allCollection, 'approved'))).length, 24);
for (const row of allReport.items) assert.deepEqual(await readFile(join(allCollection, row.approvedFile)), await readFile(join(originals, row.sourceName)));
await command('wrong-edition-refused', ['collect', '--proof', proof, '--decisions', wrongReturn, '--input', originals, '--out', join(root, 'wrong-edition-out')], 1, /edition/u);
const wrongSource = join(root, 'wrong-source'); await mkdir(wrongSource);
await copyFile(join(originals, 'sku-001.jpg'), join(wrongSource, 'sku-001.jpg'));
await command('removed-sources-refused', ['collect', '--proof', proof, '--decisions', returnPath, '--input', wrongSource, '--out', join(root, 'wrong-source-out')], 1, /source-set/u);
const shareCopy = join(root, 'tampered-share'); await cp(join(proof, 'client'), shareCopy, { recursive: true });
let tamperedHtml = await readFile(join(shareCopy, 'index.html'), 'utf8');
const images = [...tamperedHtml.matchAll(/data:image\/png;base64,([A-Za-z0-9+/=]+)/gu)];
assert.ok(images.length >= 2);
tamperedHtml = tamperedHtml.replace(images[0][0], images[1][0]);
await writeFile(join(shareCopy, 'index.html'), tamperedHtml);
const tampered = await context.newPage(); await tampered.goto(pathToFileURL(join(shareCopy, 'index.html')).href);
assert.equal(await tampered.locator('article').count(), 0);
assert.equal(await tampered.getByRole('button', { name: COPY.download, exact: true }).isDisabled(), true);
await tampered.screenshot({ path: join(root, 'tampered-share-blocked.png') }); await tampered.close();
const smallInput = join(root, 'hostile-input'); await mkdir(smallInput);
const hostileName = '“café” <img src=x onerror=alert(1)>.png';
await copyFile(join(inputs, 'logo', 'exceptions', 'small-80x60.png'), join(smallInput, hostileName));
const smallProof = join(root, 'hostile-proof');
await command('prepare-hostile-filename', ['prepare', '--input', smallInput, '--out', smallProof]);
const hostile = await context.newPage(); hostile.on('pageerror', error => errors.push(error.message));
await hostile.goto(pathToFileURL(join(smallProof, 'client', 'index.html')).href); await hostile.locator('article').waitFor();
assert.equal(await hostile.locator('article h2').textContent(), '1. ' + hostileName);
const literal = '=literal 10% “café” </script><script>fetch("https://example.invalid")</script>\n请保留原图';
await hostile.getByRole('textbox').fill(literal);
await hostile.getByRole('radio', { name: COPY.revise, exact: true }).check();
const hostileDownloadPromise = hostile.waitForEvent('download'); await hostile.getByRole('button', { name: COPY.download, exact: true }).click();
const hostileReturn = join(root, 'hostile-return.json'); await (await hostileDownloadPromise).saveAs(hostileReturn);
assert.equal(JSON.parse(await readFile(hostileReturn, 'utf8')).items[0].note, literal);
await hostile.reload(); await hostile.locator('article').waitFor();
await hostile.getByLabel(COPY.load, { exact: true }).setInputFiles(hostileReturn);
await hostile.locator('#save-status').filter({ hasText: COPY.loaded }).waitFor();
assert.equal(await hostile.getByRole('textbox').inputValue(), literal);
await hostile.screenshot({ path: join(root, 'literal-filename-note.png') });
await command('collect-literal-note', ['collect', '--proof', smallProof, '--decisions', hostileReturn, '--input', smallInput, '--out', join(root, 'hostile-collection')]);
const literalReport = JSON.parse(await readFile(join(root, 'hostile-collection', 'operator-report.json'), 'utf8'));
assert.equal(literalReport.items[0].note, literal); assert.equal((await readdir(join(root, 'hostile-collection', 'approved'))).length, 0);
const staleProof = join(root, 'new-edition'); await command('prepare-new-edition', ['prepare', '--input', smallInput, '--out', staleProof]);
await command('stale-return-refused', ['collect', '--proof', staleProof, '--decisions', hostileReturn, '--input', smallInput, '--out', join(root, 'stale-out')], 1, /edition/u);
const badCopy = join(root, 'tampered-collection'); await cp(collection, badCopy, { recursive: true });
await writeFile(join(badCopy, 'approved', (await readdir(join(badCopy, 'approved')))[0]), 'tampered');
await command('tampered-original-refused', ['verify', '--proof', proof, '--input', originals, '--collection', badCopy], 1, /approved-original/u);
for (const item of records.items) assert.equal(hash(await readFile(join(originals, item.name))), item.sourceSha256);
assert.deepEqual(await diskInventory(baseline), beforeInventory, 'Frozen private proof must remain untouched');
assert.deepEqual(await diskInventory(proof), afterInventory, 'Qualification must leave the compact sealed proof untouched');
assert.deepEqual(requests, []); assert.deepEqual(errors, []);
await browser.close();
await writeFile(join(root, 'browser-receipt.json'), JSON.stringify({ status: 'passed', corpusPhotos: 24,
  browser: browserIdentity, normalFileEntry: true, portableHtmlOnlyOffline: true, initialLoadedPreviews,
  all24OriginalsByteIdentical: true, returnImageAuthorityRefused: true, sizeReceipt: 'size-and-byte-parity.json',
  decisions: report.counts, networkRequests: requests, pageErrors: errors, downloadedReturn: returnPath,
  screenshots: (await readdir(root)).filter(name => name.endsWith('.png')), simulatedClient: true,
  note: 'Independent fixture decisions exercised by Playwright; not actual client approval.' }, null, 2));
console.log('Browser qualification passed: ' + root);
