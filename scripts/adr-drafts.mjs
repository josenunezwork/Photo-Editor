import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ADR_DIR = 'docs/adr';
const INDEX = `${ADR_DIR}/README.md`;
const NUMBERED = /^(\d{4})-.+\.md$/u;
const DRAFT = /^draft-.+\.md$/u;
const ROW = /^\| (\d{4}) \|/u;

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
  // Drafts of one landing may link each other: every text gets every new name before any file is renamed.
  const numbered = text => promoted.reduce((result, { draft, file }) => result.split(draft).join(file), text);
  const own = new Set(promoted.map(({ draft }) => `${ADR_DIR}/${draft}`));
  for (const path of new Set(promoted.flatMap(({ draft }) => trackedFilesMentioning(root, draft)))) {
    if (own.has(path) || !existsSync(resolve(root, path))) continue;
    writeFileSync(resolve(root, path), numbered(readFileSync(resolve(root, path), 'utf8')));
  }
  for (const { draft, file, text } of promoted) {
    renameSync(join(dir, draft), join(dir, file));
    writeFileSync(join(dir, file), numbered(text));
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
    // Every landing numbers its drafts here, after its own checks and before the push.
    if (result.promoted.length) process.exitCode = spawnSync('npm', ['run', '-s', 'docs:check'], { stdio: 'inherit' }).status ?? 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
