import assert from 'node:assert/strict';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

async function readJson(path) {
  const absolute = resolve(path);
  assert(!/holdout|heldout/i.test(path), 'Use only development paths');
  const canonical = await realpath(absolute);
  assert.equal(canonical, absolute);
  assert(!/holdout|heldout/i.test(canonical), 'Use only development paths');
  return JSON.parse(await readFile(canonical, 'utf8'));
}

const arm = process.argv[2];
assert(arm === 'strict' || arm === 'revised');
const root = '.tmp/g2learnq';
const [archive, baseline, candidate] = await Promise.all([
  readJson('.tmp/g2learn/mailbox-results/receipt.json'),
  readJson(root + '/baseline.json'),
  readJson(root + '/' + arm + '.json'),
]);
assert.equal(baseline.summary.checked, 50);
assert.equal(candidate.summary.checked, 50);
assert.equal(archive.methodDigest, baseline.summary.methodDigest);
assert.equal(baseline.summary.methodDigest, candidate.summary.methodDigest);
for (const result of [baseline, candidate]) {
  assert.equal(result.summary.providerCalls, 0);
  assert.equal(result.summary.spendMicros, 0);
}
const newHolds = [];
const recovered = [];
const changedHeldReasons = [];
const archiveDifferences = [];
let identicalPasses = 0;
for (const [index, prior] of baseline.rows.entries()) {
  const row = candidate.rows[index];
  const archived = archive.rows[index];
  assert.equal(prior.photoId, row.photoId);
  assert.equal(prior.photoId, archived.photoId);
  assert.equal(prior.originalSha256, row.originalSha256);
  assert.equal(prior.originalSha256, archived.originalSha256);
  assert.equal(prior.width, row.width);
  assert.equal(prior.height, row.height);
  assert.equal(prior.peopleChecked, row.peopleChecked);
  if (prior.outputDigest !== (archived.output?.outputDigest ?? null)
    || JSON.stringify(prior.confidence) !== JSON.stringify(archived.confidence)) archiveDifferences.push(row.row);
  if (prior.outputDigest && row.outputDigest) {
    assert.equal(prior.outputDigest, row.outputDigest, 'Changed native raster at row ' + row.row);
    assert.equal(prior.sourceDigest, row.sourceDigest, 'Changed decoded source at row ' + row.row);
    identicalPasses++;
  } else if (prior.outputDigest) {
    newHolds.push({ row: row.row, photoId: row.photoId, width: row.width, height: row.height,
      classicalReason: row.classicalReason, reasons: row.confidence.reasons, sheet: row.sheet, renders: row.renders });
  } else if (row.outputDigest) {
    recovered.push(row.row);
  } else if (JSON.stringify(prior.confidence) !== JSON.stringify(row.confidence)) {
    changedHeldReasons.push(row.row);
  }
}
const comparison = { baseline: baseline.summary, candidate: candidate.summary, matchingSourceHashes: 50,
  identicalPasses, newHolds, recovered, changedHeldReasons, archiveDifferences };
await writeFile(resolve(root, arm + '-comparison.json'), JSON.stringify(comparison, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(comparison, null, 2));
