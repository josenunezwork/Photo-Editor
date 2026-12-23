/**
 * Dates decision-record drafts at landing, and prints the index of records.
 *
 * Lanes write `docs/adr/draft-<lane>.md`. On the merged tree the lander runs this with no arguments:
 * every draft becomes `docs/adr/<landing day>-<title slug>.md`, loses "ADR draft" from its heading,
 * and links to it are rewritten. Nothing here may read a counter or write a file all lanes share
 * (a next number, a row in README.md): two lanes landing at once would conflict on it.
 * Records numbered before 2026-12-22 (`0219-….md`) keep their names, so "ADR 0219" still resolves.
 *
 * Usage: node scripts/adr-drafts.mjs                    date the drafts (the lander)
 *        node scripts/adr-drafts.mjs --index [words]    print every record, or those matching all words
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ADR_DIR = 'docs/adr';
const DRAFT = /^draft-(.+)\.md$/u;
const RECORD = /^(\d{4}-\d{2}-\d{2}|\d{4})-.+\.md$/u;
// One label before the title: "ADR 0188 —", "ADR — ", "Draft:", "Draft ADR (lane):", "0138 —".
const LABEL = /^(?:(?:draft\s+ADR|ADR\s+draft)(?:\s+\(?[\w-]+\)?)?|ADR(?:\s+(?:\d+|X+|N+))?|draft|\d{4}(?:-\d{2}-\d{2})?)(?:\s*[—–:]\s*|\s+-\s+)/iu;

/** The record's title without its number, date or draft label. */
export function adrTitle(text) {
  const heading = text.split('\n').find(line => line.startsWith('# '));
  if (!heading) return null;
  let title = heading.slice(2).trim().replace(/^\d+\.\s+/u, '');
  while (LABEL.test(title)) title = title.replace(LABEL, '');
  return title || null;
}

export function adrSlug(title, max = 60) {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '');
  if (slug.length <= max) return slug;
  const cut = slug.slice(0, max + 1);
  const end = cut.lastIndexOf('-');
  return (end > 0 ? cut.slice(0, end) : slug.slice(0, max)).replace(/-+$/u, '');
}

/** Every record in the directory: numbered ones, then dated ones, then drafts not landed yet. */
export function adrRecords(root) {
  const dir = resolve(root, ADR_DIR);
  return readdirSync(dir).sort().flatMap(file => {
    const id = RECORD.exec(file)?.[1] ?? (DRAFT.test(file) ? 'draft' : null);
    return id ? [{ id, file, title: adrTitle(readFileSync(join(dir, file), 'utf8')) ?? file }] : [];
  });
}

/** The printed index, one record a line, kept to those whose line holds every word. */
export function adrIndex(root, words = []) {
  return adrRecords(root)
    .map(({ id, file, title }) => `${id.padEnd(10)}  ${title}  (${ADR_DIR}/${file})`)
    .filter(line => words.every(word => line.toLowerCase().includes(word.toLowerCase())));
}

function trackedFilesMentioning(root, needles) {
  try {
    return execFileSync('git', ['grep', '-l', '-z', '-F', ...needles.flatMap(needle => ['-e', needle])], { cwd: root, encoding: 'utf8' })
      .split('\0').filter(Boolean);
  } catch (error) {
    if (error.status === 1) return [];
    throw error;
  }
}

/** The local calendar day, as YYYY-MM-DD. */
function localDay(now = new Date()) {
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, '0')).join('-');
}

export function promoteAdrDrafts(root, day = localDay()) {
  const dir = resolve(root, ADR_DIR);
  const taken = new Set(readdirSync(dir));
  // Name every draft before writing anything, so a refusal leaves the tree as it was.
  const promoted = [...taken].filter(name => DRAFT.test(name)).sort().map(draft => {
    const title = adrTitle(readFileSync(join(dir, draft), 'utf8'));
    if (!title) throw new Error(`${ADR_DIR}/${draft} has no "# " title`);
    const lane = DRAFT.exec(draft)[1];
    const slug = adrSlug(title) || lane;
    // Two records with one title on one day: the lane name, unique by branch, tells them apart.
    const file = [`${day}-${slug}.md`, `${day}-${slug}-${lane}.md`].find(name => !taken.has(name));
    if (!file) throw new Error(`${ADR_DIR}/${draft}: ${day}-${slug}-${lane}.md already exists`);
    taken.add(file);
    return { draft, file, title };
  });
  if (!promoted.length) return [];
  // Links first, while drafts still have their tracked names: one draft may link to another.
  for (const path of trackedFilesMentioning(root, promoted.map(({ draft }) => draft))) {
    const absolute = resolve(root, path);
    if (!existsSync(absolute)) continue;
    const source = readFileSync(absolute, 'utf8');
    writeFileSync(absolute, promoted.reduce((text, { draft, file }) => text.split(draft).join(file), source));
  }
  for (const { draft, file, title } of promoted) {
    const lines = readFileSync(join(dir, draft), 'utf8').split('\n');
    lines[lines.findIndex(line => line.startsWith('# '))] = `# ${title}`;
    writeFileSync(join(dir, draft), lines.join('\n'));
    renameSync(join(dir, draft), join(dir, file));
  }
  return promoted.map(({ draft, file }) => ({ draft, file }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [mode, ...words] = process.argv.slice(2);
    if (mode === '--index') {
      for (const line of adrIndex(process.cwd(), words)) console.log(line);
    } else if (mode !== undefined) {
      throw new Error('Usage: node scripts/adr-drafts.mjs [--index [words]]');
    } else {
      const promoted = promoteAdrDrafts(process.cwd());
      for (const { draft, file } of promoted) console.log(`ADR ${draft} -> ${file}`);
      if (!promoted.length) console.log('ADR drafts: none');
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
