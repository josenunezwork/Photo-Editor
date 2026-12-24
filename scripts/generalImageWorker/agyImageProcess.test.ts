import { access, chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, truncate, utimes, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AGY_IMAGE_MAX_RESULT_BYTES, agyImagePromptNamesFile, readAgyImageResult, runAgyImageCall, sweepAgyImageFolders } from './agyImageProcess';

const ID = '11111111-2222-4333-8444-555555555555';
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
async function temporary(): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gia-agy-image-')));
  roots.push(root);
  return root;
}

/** A stand-in for agy: `body` runs with the arguments, the result root and a call counter. */
async function fakeAgy(body: string) {
  const root = await temporary(), path = join(root, 'agy'), results = join(root, 'brain');
  await mkdir(results);
  await writeFile(path, `#!${process.execPath}
const fs = require('fs'), path = require('path'), root = ${JSON.stringify(root)}, results = ${JSON.stringify(results)}, id = ${JSON.stringify(ID)};
const args = process.argv.slice(2), countFile = path.join(root, 'count');
const call = 1 + (fs.existsSync(countFile) ? Number(fs.readFileSync(countFile, 'utf8')) : 0);
fs.writeFileSync(countFile, String(call));
const folder = path.join(results, id);
const reply = (response, more = {}) => process.stdout.write(JSON.stringify({ event: 'init' }) + '\\n' + JSON.stringify({ event: 'result', result: { conversation_id: id, status: 'SUCCESS', response, ...more } }) + '\\n');
/** Asks this call's gate the way agy does before a tool call, and says whether it allowed it. */
const gate = (name, args = {}) => {
  const hook = JSON.parse(fs.readFileSync('.agents/hooks.json', 'utf8'))['gimpshop-image-gate'].PreToolUse[0].hooks[0];
  return JSON.parse(require('child_process').execFileSync('/bin/sh', ['-c', hook.command], { input: JSON.stringify({ toolCall: { name, args } }), encoding: 'utf8' })).decision === 'allow';
};
const given = () => fs.readdirSync('.').filter(name => name.startsWith('image-')).sort().map(name => path.join(process.cwd(), name));
const edits = () => gate('invoke_subagent') && gate('generate_image', { ImagePaths: given() });
const make = (name = 'edit_1.jpg', text = 'picture') => { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(path.join(folder, name), text); return path.join(folder, name); };
${body}
`);
  await chmod(path, 0o700);
  const info = await stat(path);
  const executable = { path, requestedPath: path, identity: String(info.ino) };
  const run = (signal = new AbortController().signal, more: Partial<Parameters<typeof runAgyImageCall>[0]> = {}) => runAgyImageCall({
    executable, images: [{ bytes: Buffer.from('photo'), extension: 'jpg' }, { bytes: Buffer.from('mask'), extension: 'png' }], prompt: 'Remove the "red" ball.\nKeep the wall.', aspectRatio: '4:3',
    signal, retryWaitMs: 1, killGraceMs: 100, resultRoot: results, ...more,
  });
  return { root, results, run, calls: async () => Number(await readFile(join(root, 'count'), 'utf8')) };
}
const gone = (path: string) => access(path).then(() => false, () => true);

describe('agy image call', () => {
  it('sends the pictures from a private folder, refuses every other tool, and removes the folder', async () => {
    const agy = await fakeAgy(`
      const directory = args[args.indexOf('--add-dir') + 1];
      fs.writeFileSync(path.join(root, 'seen.json'), JSON.stringify({ args, input: JSON.parse(fs.readFileSync(0, 'utf8')), cwd: process.cwd(), directory, mode: fs.statSync(directory).mode & 0o777,
        files: fs.readdirSync(directory).filter(name => name !== '.agents').map(name => [name, fs.readFileSync(path.join(directory, name), 'utf8')]), keys: Object.keys(process.env).filter(name => /KEY|TOKEN/.test(name)) }));
      edits(); reply('Waiting for the subagent.\\n' + make());`);
    expect(Buffer.from(await agy.run()).toString()).toBe('picture');
    const seen = JSON.parse(await readFile(join(agy.root, 'seen.json'), 'utf8')) as { args: string[]; input: { event: string; message: { content: string } }; cwd: string; directory: string; mode: number; files: string[][]; keys: string[] };
    expect(seen).toMatchObject({ cwd: seen.directory, mode: 0o700, files: [['image-1.jpg', 'photo'], ['image-2.png', 'mask']], keys: [] });
    expect(seen.args).not.toContain('--dangerously-skip-permissions');
    expect(seen.args).toEqual(expect.arrayContaining(['--sandbox', '--no-server', '--input-format', 'stream-json', '--output-format']));
    expect(JSON.parse(seen.args[seen.args.indexOf('--settings') + 1]!)).toEqual({ permissions: { allow: [], deny: ['command(*)', 'read_file(*)', 'write_file(*)', 'read_url(*)', 'mcp(*)'] } });
    const brief = seen.input.message.content;
    // Other programs can read the arguments of a running program.
    expect(seen.args.join(' ')).not.toMatch(/ball|wall/);
    expect(brief).toContain(JSON.stringify([join(seen.directory, 'image-1.jpg'), join(seen.directory, 'image-2.png')]));
    expect(brief).toContain(JSON.stringify('Remove the "red" ball.\nKeep the wall.'));
    expect(await gone(seen.directory)).toBe(true);
  });

  it('tries a capacity refusal once more, then reports it; a used-up quota is reported at once', async () => {
    const busy = await fakeAgy(`reply('generate_image failed: HTTP 503 UNAVAILABLE "No capacity available"');`);
    await expect(busy.run()).rejects.toMatchObject({ reason: 'capacity', sent: true });
    expect(await busy.calls()).toBe(2);
    const briefly = await fakeAgy(`edits(); if (call === 1) reply('503 UNAVAILABLE'); else reply(make());`);
    expect(Buffer.from(await briefly.run()).toString()).toBe('picture');
    // agy reports a used-up quota on stderr, and may still exit 0 with an error envelope.
    const used = await fakeAgy(`process.stderr.write('AGY_ERROR: {"status":"RESOURCE_EXHAUSTED","error_code":429}\\n'); reply('', { status: 'ERROR', error: 'Individual quota reached' });`);
    await expect(used.run()).rejects.toMatchObject({ reason: 'quota', sent: true });
    expect(await used.calls()).toBe(1);
  });

  it('kills the whole group on Stop and at the time limit, and removes the folder', async () => {
    const stubborn = `
      const child = require('child_process').spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); process.send("up")'], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      child.once('message', () => fs.writeFileSync(path.join(root, 'up.json'), JSON.stringify({ child: child.pid, own: process.pid, directory: process.cwd() })));
      setInterval(() => {}, 1000);`;
    const agy = await fakeAgy(stubborn), stop = new AbortController();
    const running = agy.run(stop.signal).catch((error: unknown) => error);
    let up = null as { child: number; own: number; directory: string } | null;
    while (!up) { up = JSON.parse(await readFile(join(agy.root, 'up.json'), 'utf8').catch(() => 'null') || 'null') as typeof up; await new Promise(resolve => setTimeout(resolve, 5)); }
    stop.abort();
    expect(await running).toMatchObject({ reason: 'stopped' });
    for (const pid of [up.child, up.own]) expect(() => process.kill(pid, 0)).toThrow();
    expect(await gone(up.directory)).toBe(true);
    const slow = await fakeAgy('setInterval(() => {}, 1000);');
    await expect(slow.run(undefined, { wallMs: 60 })).rejects.toMatchObject({ reason: 'timeout', sent: true });
  });

  it('finds anything that could name a place on this device', () => {
    for (const place of ['/Volumes/a/b.jpg', '../../../Volumes/a/b.jpg', './../a/b.jpg', '//Volumes/a/b.jpg', '/./Volumes/a/b.jpg', '$HOME', '${HOME}', '~a', '~', '(~a)', 'a\\b.jpg', 'FILE:x', '/System/Volumes/Data/b.jpg', '1/2 inch']) {
      expect({ place, found: agyImagePromptNamesFile(`Blend in ${place} here`) }).toEqual({ place, found: true });
    }
    expect(agyImagePromptNamesFile('Remove the $5 tag, the 24-7 sign and the "a.b" label; keep 50% of the glow.')).toBe(false);
  });

  it('lets agy use its image tool once, on the given pictures only, and no other tool', async () => {
    const agy = await fakeAgy(`
      const asked = [gate('run_command', { CommandLine: 'ls' }), gate('invoke_subagent'), gate('invoke_subagent'), gate('generate_image', { ImagePaths: [path.join(root, 'other.jpg')] }),
        gate('generate_image', { ImagePaths: [...given(), path.join(root, 'other.jpg')] }), gate('generate_image'), gate('generate_image', { ImagePaths: given() }), gate('generate_image', { ImagePaths: given() })];
      fs.writeFileSync(path.join(root, 'asked.json'), JSON.stringify(asked)); reply(make());`);
    await agy.run();
    expect(JSON.parse(await readFile(join(agy.root, 'asked.json'), 'utf8'))).toEqual([false, true, false, false, false, false, true, false]);
  });

  it('throws the picture away when the gate did not see which one agy used', async () => {
    const skipped = await fakeAgy('reply(make());');
    await expect(skipped.run()).rejects.toMatchObject({ reason: 'unconfirmed', sent: true });
    const other = await fakeAgy(`gate('invoke_subagent'); gate('generate_image', { ImagePaths: [path.join(root, 'other.jpg')] }); reply(make());`);
    await expect(other.run()).rejects.toMatchObject({ reason: 'unconfirmed' });
    // A gate that cannot start is a refusal, not a yes.
    const broken = await fakeAgy(`fs.writeFileSync('.agents/gate.cjs', 'syntax error here'); fs.writeFileSync(path.join(root, 'asked.json'), JSON.stringify(gate('invoke_subagent'))); reply(make());`);
    await expect(broken.run()).rejects.toMatchObject({ reason: 'unconfirmed' });
    expect(JSON.parse(await readFile(join(broken.root, 'asked.json'), 'utf8'))).toBe(false);
  });

  it('sweeps the folders of engines that are gone, and no others', async () => {
    const parent = await temporary(), dead = spawn('/usr/bin/true');
    await new Promise(resolve => { dead.once('exit', resolve); });
    const stale = join(parent, `gimpshop-agy-image-${String(dead.pid)}-abc123`), old = join(parent, `gimpshop-agy-image-${String(process.pid)}-old123`), own = join(parent, `gimpshop-agy-image-${String(process.pid)}-abc123`), other = join(parent, 'other-1-abc123');
    for (const folder of [stale, old, own, other]) await mkdir(folder);
    await utimes(old, 1, 1);
    await symlink(other, join(parent, `gimpshop-agy-image-${String(dead.pid)}-link12`));
    await sweepAgyImageFolders(parent);
    expect(await Promise.all([stale, old, own, other].map(gone))).toEqual([true, true, false, false]);
  });
});

describe('agy image result', () => {
  async function conversation() {
    const root = await temporary(), results = join(root, 'brain'), folder = join(results, ID), outside = join(root, 'outside');
    await mkdir(folder, { recursive: true });
    await mkdir(outside);
    await writeFile(join(outside, 'other.jpg'), 'other');
    return { results, folder, outside, read: (reply = '', id: unknown = ID, startedAt = Date.now()) => readAgyImageResult(id, reply, startedAt, results).then(bytes => Buffer.from(bytes).toString()) };
  }

  it('takes the one new picture of its own conversation', async () => {
    const { folder, read } = await conversation();
    await writeFile(join(folder, 'edit.jpg'), 'mine');
    await writeFile(join(folder, 'notes.txt'), 'x');
    expect(await read(join(folder, 'edit.jpg'))).toBe('mine');
    await expect(read('', ID, Date.now() + 60_000)).rejects.toMatchObject({ reason: 'no-image' });
    await writeFile(join(folder, 'second.png'), 'also');
    await expect(read()).rejects.toMatchObject({ reason: 'no-image' });
  });

  it('refuses anything outside that directory', async () => {
    const { folder, outside, read } = await conversation();
    await expect(read('', '../outside')).rejects.toMatchObject({ reason: 'no-image' });
    await expect(read(join(outside, 'other.jpg'))).rejects.toMatchObject({ reason: 'no-image' });
    await writeFile(join(folder, 'edit.jpg'), 'mine');
    await expect(read(join(outside, 'other.jpg'))).rejects.toMatchObject({ reason: 'no-image' });
  });

  it('refuses a link and an oversized file', async () => {
    const linked = await conversation();
    await symlink(join(linked.outside, 'other.jpg'), join(linked.folder, 'edit.jpg'));
    await expect(linked.read()).rejects.toMatchObject({ reason: 'no-image' });
    const large = await conversation();
    await writeFile(join(large.folder, 'edit.jpg'), '');
    await truncate(join(large.folder, 'edit.jpg'), AGY_IMAGE_MAX_RESULT_BYTES + 1);
    await expect(large.read()).rejects.toMatchObject({ reason: 'no-image' });
  });
});
