import { lstat, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isRecord } from '@/lib/guards';
import { digest } from './calibrationData';
import { parseCalibrationChecks, type CalibrationCheck, type CheckLabel } from './calibrationJudge';
import { assertExternalKey, LABEL_ITEM_ID, LABELS_DIR, type LabelKeyItem, type LabelPackKey } from './labelInterchange';
import { unanimousReference, wilson95 } from './labelPack';

const FAMILIES = ['Sol', 'Gemini', 'Claude'] as const;
const HEADING = '### model consensus, not human ground truth';
const START = '<!-- in-session-label-consensus:start -->';
const END = '<!-- in-session-label-consensus:end -->';
const TONE_CHECK = 'check-1';

const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isLabel = (value: unknown): value is CheckLabel => value === 'pass' || value === 'fail' || value === 'uncertain';
const isBinary = (value: CheckLabel | 'contested' | null): value is 'pass' | 'fail' => value === 'pass' || value === 'fail';

function isKeyItem(value: unknown): value is LabelKeyItem {
  if (!isRecord(value) || !text(value.itemId) || !LABEL_ITEM_ID.test(value.itemId)
    || !text(value.outputId) || !/^[a-f0-9]{24}$/.test(value.outputId)
    || !text(value.runKey) || !finite(value.archive) || !Number.isSafeInteger(value.archive) || value.archive < 0
    || !text(value.stratum) || !['ready-but-failed', 'judge-vs-judge', 'judge-vs-measure', 'clear-pass', 'clear-fail'].includes(value.stratum)
    || !text(value.itemSha256) || !/^[a-f0-9]{64}$/.test(value.itemSha256)
    || !Array.isArray(value.checks) || !value.checks.length) return false;
  const ids = new Set<string>();
  for (const check of value.checks) {
    if (!isRecord(check) || !text(check.id) || ids.has(check.id) || !text(check.type)
      || !isLabel(check.sol) || !isLabel(check.gemini)) return false;
    ids.add(check.id);
  }
  const tone = value.tone;
  return tone === null || (isRecord(tone) && ids.has(TONE_CHECK) && isLabel(tone.label)
    && [tone.sourceCode, tone.resultCode, tone.target, tone.full, tone.zero, tone.error].every(finite));
}

function parseKey(raw: unknown): LabelPackKey {
  if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.items) || !raw.items.length || !raw.items.every(isKeyItem)) {
    throw new Error('Invalid private blind pack key.');
  }
  const { items } = raw;
  if (new Set(items.map(item => item.itemId)).size !== items.length || new Set(items.map(item => item.outputId)).size !== items.length) {
    throw new Error('Duplicate item or output in the private blind pack key.');
  }
  return { version: 1, items };
}

export function parseLabelSubmission(raw: string, item: { itemId: string; checks: readonly { id: string }[] }): CalibrationCheck[] {
  const value: unknown = JSON.parse(raw);
  if (!isRecord(value) || Object.keys(value).length !== 2 || value.itemId !== item.itemId) {
    throw new Error('Expected only the matching itemId and a checks array.');
  }
  const checks = parseCalibrationChecks(JSON.stringify({ checks: value.checks }), item.checks.map(check => check.id));
  if (checks.some(({ reason }) => reason.length > 500 || /[\r\n]/.test(reason))) {
    throw new Error('Each check needs one short reason on a single line.');
  }
  return checks;
}

interface LabelledItem {
  readonly item: LabelKeyItem;
  readonly claude: readonly CalibrationCheck[];
}

type Reference = NonNullable<ReturnType<typeof unanimousReference>>;
interface ConsensusRow {
  readonly item: LabelKeyItem;
  readonly id: string;
  readonly type: string;
  readonly votes: readonly [CheckLabel, CheckLabel, CheckLabel];
  readonly reference: Reference;
}

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const fraction = (count: number, total: number) => total ? `${count}/${total} (${pct(count / total)})` : '—';
const cell = (value: string) => value.replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');

function summarizeType(type: string, rows: readonly ConsensusRow[]): string {
  const count = (reference: Reference) => rows.filter(row => row.reference === reference).length;
  const contested = count('contested');
  const interval = wilson95(contested, rows.length);
  return `| ${cell(type)} | ${count('pass')} | ${count('fail')} | ${count('uncertain')} | ${fraction(contested, rows.length)} | ${interval ? interval.map(pct).join('–') : '—'} |`;
}

function matchRates(
  rows: readonly ConsensusRow[], family: number, referenceFor: (row: ConsensusRow) => CheckLabel | 'contested' | null,
) {
  const counts = { pass: { matches: 0, total: 0 }, fail: { matches: 0, total: 0 } };
  for (const row of rows) {
    const reference = referenceFor(row);
    if (!isBinary(reference)) continue;
    counts[reference].total++;
    if (row.votes[family] === reference) counts[reference].matches++;
  }
  return [counts.pass, counts.fail].map(({ matches, total }) => fraction(matches, total));
}

function toneConflictRow(row: ConsensusRow): string[] {
  const { tone, itemId } = row.item;
  if (tone === null || row.id !== TONE_CHECK) return [];
  const conflicts = row.votes.flatMap((vote, index) => isBinary(vote) && vote !== tone.label ? [FAMILIES[index]!] : []);
  return [
    `| ${itemId} | ${tone.sourceCode.toFixed(2)} → ${tone.resultCode.toFixed(2)} | ${tone.target} | ${tone.error.toFixed(2)} | ${tone.label} | ${row.votes.join(' | ')} | ${isBinary(tone.label) ? conflicts.join(', ') || '—' : 'Measure unresolved'} |`,
  ];
}

export function renderLabelConsensus(items: readonly LabelledItem[]): string {
  const ordered = items.slice().sort((a, b) => a.item.itemId.localeCompare(b.item.itemId));
  const rows = ordered.flatMap(({ item, claude }) => {
    const labels = new Map(claude.map(check => [check.id, check.label]));
    return item.checks.map(({ id, type, sol, gemini }): ConsensusRow => {
      const label = labels.get(id);
      if (label === undefined) throw new Error('Missing Claude label in consensus.');
      const votes = [sol, gemini, label] as const;
      return { item, id, type, votes, reference: unanimousReference(votes)! };
    });
  });
  const groups = new Map<string, ConsensusRow[]>();
  for (const row of rows) {
    const group = groups.get(row.type) ?? [];
    group.push(row);
    groups.set(row.type, group);
  }
  const contested = rows.filter(row => row.reference === 'contested');
  const measures = rows.flatMap(toneConflictRow);

  return [
    '#### In-session Claude label pack',
    '',
    `The blind pack contains ${items.length} DEV outputs and ${rows.length} checks. Sol and Gemini each contribute a three-call replay majority. Claude contributes one in-session label per check. The reference is unanimous only when all three labels agree. Unanimous uncertain checks count toward coverage and stay outside the sensitivity and specificity denominators.`,
    '',
    'The 95% Wilson intervals describe the contested share of this enriched sample of related photos and checks. The independent three-family replay acceptance rule remains uncalibrated.',
    '',
    '| Check type | Unanimous pass | Unanimous fail | Unanimous uncertain | Contested / labelled | 95% Wilson interval |',
    '| --- | ---: | ---: | ---: | ---: | --- |',
    summarizeType('All checks', rows),
    ...[...groups].sort(([a], [b]) => a.localeCompare(b)).map(([type, group]) => summarizeType(type, group)),
    '',
    'The unanimous-reference rates are 100% by construction wherever the denominator is positive because each family supplied the same votes used to construct that reference. The peer columns compare each family with the other two when those two agree on a binary label. An uncertain vote counts as a disagreement with a binary peer reference.',
    '',
    '| Family | Sensitivity on unanimous passes | Specificity on unanimous fails | Sensitivity on peer passes | Specificity on peer fails |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...FAMILIES.map((family, index) => {
      const unanimous = matchRates(rows, index, row => row.reference);
      const peers = matchRates(rows, index, row => {
        const [first, second] = row.votes.filter((_, voter) => voter !== index);
        return first === second ? first ?? null : null;
      });
      return `| ${family} | ${[...unanimous, ...peers].join(' | ')} |`;
    }),
    '',
    '##### Contested checks',
    '',
    ...(contested.length ? [
      '| Blind item | Check type | Rubric ID | Sol | Gemini | Claude |',
      '| --- | --- | --- | --- | --- | --- |',
      ...contested.map(row => `| ${row.item.itemId} | ${cell(row.type)} | ${cell(row.id)} | ${row.votes.join(' | ')} |`),
    ] : ['Zero contested checks.']),
    '',
    '##### Judge versus measure',
    '',
    'The E10 tone comparison uses the registered luma target. A conflict requires a binary visual label opposite a binary measured label. The rubric also considers the visible character of the brightening.',
    '',
    ...(measures.length ? [
      '| Blind item | Source → result luma | Target | Error | Measure | Sol | Gemini | Claude | Conflict |',
      '| --- | --- | ---: | ---: | --- | --- | --- | --- | --- |',
      ...measures,
    ] : ['The sample contains zero mapped tone measurements.']),
    '',
  ].join('\n');
}

export function putLabelConsensus(ledger: string, report: string): string {
  const lines = ledger.split('\n');
  const heading = lines.indexOf(HEADING);
  if (heading === -1 || heading !== lines.lastIndexOf(HEADING)) throw new Error('Expected one model consensus heading in the ledger.');
  const next = lines.findIndex((line, index) => index > heading && /^#{1,3} /.test(line));
  const sectionEnd = next === -1 ? lines.length : next;
  const start = lines.indexOf(START);
  const end = lines.indexOf(END);
  const block = [START, report.trimEnd(), END];
  if (start === -1 && end === -1) {
    return [lines.slice(0, sectionEnd).join('\n').trimEnd(), '', ...block, '', ...lines.slice(sectionEnd)].join('\n');
  }
  if (start <= heading || end <= start || end >= sectionEnd || start !== lines.lastIndexOf(START) || end !== lines.lastIndexOf(END)) {
    throw new Error('Malformed in-session label report markers in the ledger.');
  }
  return [...lines.slice(0, start), ...block, ...lines.slice(end + 1)].join('\n');
}

export async function importLabelPack(options: { pack: string; key: string; ledger: string }) {
  const pack = await realpath(options.pack);
  const keyFile = await realpath(options.key);
  assertExternalKey(pack, keyFile);
  const key = parseKey(JSON.parse(await readFile(keyFile, 'utf8')) as unknown);
  const labelsDir = join(pack, LABELS_DIR);
  if (!(await lstat(labelsDir)).isDirectory()) throw new Error('Expected an ordinary labels directory inside the pack.');
  const expected = new Set(key.items.map(({ itemId }) => `${itemId}.json`));
  const submitted = (await readdir(labelsDir, { withFileTypes: true })).filter(entry => entry.name.endsWith('.json'));
  if (submitted.some(entry => !entry.isFile() || !expected.has(entry.name))) throw new Error('Unexpected JSON entry in the labels directory.');
  if (submitted.length !== expected.size) {
    throw new Error(`Label pack incomplete: received ${submitted.length}/${expected.size} item files. Ledger unchanged.`);
  }
  const labelled = await Promise.all(key.items.map(async (item): Promise<LabelledItem> => {
    const itemFile = join(pack, item.itemId, 'item.json');
    if (await realpath(itemFile) !== itemFile || digest(await readFile(itemFile)) !== item.itemSha256) {
      throw new Error(`Pack item ${item.itemId} differs from the private key.`);
    }
    try {
      const raw = await readFile(join(labelsDir, `${item.itemId}.json`), 'utf8');
      return { item, claude: parseLabelSubmission(raw, item) };
    } catch (error) {
      throw new Error(`Invalid labels for ${item.itemId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }));

  const ledgerPath = resolve(options.ledger);
  const stat = await lstat(ledgerPath);
  if (!stat.isFile()) throw new Error('Expected the engine ledger to be an ordinary file.');
  const previous = await readFile(ledgerPath, 'utf8');
  const next = putLabelConsensus(previous, renderLabelConsensus(labelled));
  if (next !== previous) {
    const temporary = await mkdtemp(join(dirname(ledgerPath), '.label-consensus-'));
    try {
      const nextPath = join(temporary, 'ledger.md');
      await writeFile(nextPath, next, { mode: stat.mode & 0o777 });
      await rename(nextPath, ledgerPath);
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }
  return { items: labelled.length, checks: labelled.reduce((sum, item) => sum + item.claude.length, 0) };
}

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2).filter(arg => arg !== '--'), options: {
    pack: { type: 'string' }, key: { type: 'string' },
  } });
  if (!values.pack || !values.key) {
    throw new Error('Usage: npx vite-node --script scripts/engine-eval/labelImport.ts --pack <blind pack> --key <private key file>');
  }
  const ledger = 'docs/engine-loop/ledger.md';
  const { items, checks } = await importLabelPack({ pack: values.pack, key: values.key, ledger });
  console.log(`Imported ${checks} checks from ${items} blind items into ${ledger}.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
