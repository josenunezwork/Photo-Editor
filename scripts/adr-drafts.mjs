/**
 * Numbers ADR drafts at landing. Lanes write `docs/adr/draft-<lane>.md`; two lanes that each
 * picked "the next free number" used to collide on the number and on the index row. The lander
 * runs this on the merged tree: every draft gets the next number after the highest one in the
 * directory or the index, is renamed and retitled, links to it are rewritten, and the index gains
 * a row for every numbered record that lacks one. Usage: node scripts/adr-drafts.mjs
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ADR_DIR = 'docs/adr';
const INDEX = `${ADR_DIR}/README.md`;
const NUMBERED = /^(\d{4})-.+\.md$/u;
const DRAFT = /^draft-.+\.md$/u;
const ROW = /^\| (\d{4}) \|/u;

/** The record's title without its "ADR 0188 —", "ADR draft —" or "1." numbering prefix. */
export function adrTitle(text) {
  const heading = text.split('\n').find(line => line.startsWith('# '));
  if (!heading) return null;
  const title = heading.slice(2).trim()
    .replace(/^ADR\s+(?:\d+|draft|X+|N+)\s*[—–:-]\s*/iu, '')
    .replace(/^\d+\.\s+/u, '');
  return title || null;
}

export function adrSlug(title, max = 60) {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '');
  if (slug.length <= max) return slug;
  const cut = slug.slice(0, max + 1);
  const end = cut.lastIndexOf('-');
  return (end > 0 ? cut.slice(0, end) : slug.slice(0, max)).replace(/-+$/u, '');
}

const isIndexed = (index, file) => index.includes(`](${file})`) || index.includes('`' + file + '`');

/** Adds a row for each numbered record the index does not name, in number order. */
function withRows(index, rows) {
  const lines = index.split('\n');
  for (const { number, row } of rows) {
    let at = -1;
    for (let i = 0; i < lines.length; i++) {
      const match = ROW.exec(lines[i]);
      if (match && match[1] <= number) at = i;
    }
    if (at < 0) at = lines.findIndex(line => /^\|\s*-+\s*\|/u.test(line));
    if (at < 0) throw new Error(`${INDEX} has no records table`);
    lines.splice(at + 1, 0, row);
  }
  return lines.join('\n');
}

function plan(root) {
  const dir = resolve(root, ADR_DIR);
  const files = readdirSync(dir).filter(name => NUMBERED.test(name)).sort();
  const index = readFileSync(resolve(root, INDEX), 'utf8');
  const counts = new Map();
  for (const file of files) { const n = NUMBERED.exec(file)[1]; counts.set(n, (counts.get(n) ?? 0) + 1); }
  const duplicates = [...counts].filter(([, count]) => count > 1).map(([n]) => n).sort();
  const missing = files.filter(file => !isIndexed(index, file)).map(file => {
    const text = readFileSync(join(dir, file), 'utf8');
    const number = NUMBERED.exec(file)[1];
    return { file, number, row: `| ${number} | [${adrTitle(text) ?? file}](${file}) |` };
  });
  return { index, duplicates, missing };
}

/** Regenerates the index rows: every numbered record gets a row; existing rows are kept as written. */
export function syncAdrIndex(root) {
  const { index, duplicates, missing } = plan(root);
  if (missing.length) writeFileSync(resolve(root, INDEX), withRows(index, missing));
  return { indexed: missing.map(({ file }) => file), duplicates };
}

function trackedFilesMentioning(root, needle) {
  try {
    return execFileSync('git', ['grep', '-l', '-F', '-e', needle], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  } catch (error) {
    if (error.status === 1) return [];
    throw error;
  }
}

export function promoteAdrDrafts(root) {
  const dir = resolve(root, ADR_DIR);
  const drafts = readdirSync(dir).filter(name => DRAFT.test(name)).sort();
  const index = readFileSync(resolve(root, INDEX), 'utf8');
  const used = [
    ...readdirSync(dir).map(name => NUMBERED.exec(name)?.[1]),
    ...index.split('\n').map(line => ROW.exec(line)?.[1]),
  ].filter(Boolean).map(Number);
  let next = Math.max(0, ...used) + 1;
  // Validate every draft before writing anything, so a refusal leaves the tree as it was.
  const promoted = drafts.map(draft => {
    const text = readFileSync(join(dir, draft), 'utf8');
    const title = adrTitle(text);
    if (!title) throw new Error(`${ADR_DIR}/${draft} has no "# " title`);
    if (next > 9999) throw new Error(`ADR number would run past 9999 for ${ADR_DIR}/${draft}`);
    const number = String(next++).padStart(4, '0');
    const file = `${number}-${adrSlug(title) || draft.slice('draft-'.length, -3)}.md`;
    const lines = text.split('\n');
    lines[lines.findIndex(line => line.startsWith('# '))] = `# ADR ${number} — ${title}`;
    return { draft, file, number, text: lines.join('\n') };
  });
  for (const { draft, file, text } of promoted) {
    for (const path of trackedFilesMentioning(root, draft)) {
      if (path === `${ADR_DIR}/${draft}` || !existsSync(resolve(root, path))) continue;
      const source = readFileSync(resolve(root, path), 'utf8');
      writeFileSync(resolve(root, path), source.split(draft).join(file));
    }
    renameSync(join(dir, draft), join(dir, file));
    writeFileSync(join(dir, file), text);
  }
  const { indexed, duplicates } = syncAdrIndex(root);
  return { promoted: promoted.map(({ draft, file, number }) => ({ draft, file, number })), indexed, duplicates };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = promoteAdrDrafts(process.cwd());
    for (const { draft, file } of result.promoted) console.log(`ADR ${draft} -> ${file}`);
    for (const file of result.indexed) console.log(`ADR index row added: ${file}`);
    for (const number of result.duplicates) console.log(`WARN two ADR files share number ${number}; renumber one by hand`);
    if (!result.promoted.length && !result.indexed.length) console.log('ADR drafts: none; index complete');
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
