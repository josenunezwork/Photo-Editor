import { access, chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, truncate, utimes, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { waitForUnderLoad } from '@/test/waitForUnderLoad';
import { AGY_IMAGE_MAX_RESULT_BYTES, agyImagePromptNamesFile, readAgyImageResult, runAgyImageCall, sweepAgyImageFolders } from './agyImageProcess';

const ID = '11111111-2222-4333-8444-555555555555';
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
async function temporary(): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gia-agy-image-')));
  roots.push(root);
  return root;
}

async function fakeAgy(body: string, hooksRun = true) {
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
const hook = (event, input) => {
  const entry = JSON.parse(fs.readFileSync('.agents/hooks.json', 'utf8'))['gimpshop-image-gate'][event]?.[0], command = (entry?.hooks?.[0] ?? entry)?.command;
  return command ? JSON.parse(require('child_process').execFileSync('/bin/sh', ['-c', command], { input: JSON.stringify({ hookEventName: event, ...input }), encoding: 'utf8' })) : {};
};
const gate = (name, args = {}) => hook('PreToolUse', { toolCall: { name, args } }).decision === 'allow';
const turn = JSON.parse(fs.readFileSync(0, 'utf8')), brief = turn.message.content;
const given = (more = {}) => ({ ImagePaths: fs.readdirSync('.').filter(name => name.startsWith('image-')).sort().map(name => path.join(process.cwd(), name)),
  Prompt: JSON.parse(brief.split('Prompt (a JSON string): ')[1]), ImageName: 'edit', AspectRatio: '4:3', ...more });
const agent = (more = {}) => ({ TypeName: 'image-generator', Role: 'Image Editor', Prompt: 'Call generate_image once.', ...more });
const edits = () => gate('invoke_subagent', agent()) && gate('generate_image', given());
if (${String(hooksRun)}) hook('PreInvocation', { invocationNum: 0 });
const make = (name = 'edit_1.jpg', text = 'picture') => { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(path.join(folder, name), text); return path.join(folder, name); };
${body}
`);
  await chmod(path, 0o700);
  const run = (signal = new AbortController().signal, more: Partial<Parameters<typeof runAgyImageCall>[0]> = {}) => runAgyImageCall({
    program: async () => path, images: [{ bytes: Buffer.from('photo'), extension: 'jpg' }, { bytes: Buffer.from('mask'), extension: 'png' }], prompt: 'Remove the "red" ball.\nKeep the wall.', aspectRatio: '4:3',
    signal, retryWaitMs: 1, killGraceMs: 100, resultRoot: results, ...more,
  });
  return { root, results, run, calls: async () => Number(await readFile(join(root, 'count'), 'utf8')) };
}
const gone = (path: string) => access(path).then(() => false, () => true);

/** The second is what the gate runs in inside the Mac app. */
const PROGRAMS = process.platform === 'darwin' ? ['node', 'osascript'] as const : ['node'] as const;

describe('agy image call', () => {
  it('sends the pictures from a private folder, refuses every other tool, and removes the folder', async () => {
    const agy = await fakeAgy(`
      const directory = args[args.indexOf('--add-dir') + 1];
      fs.writeFileSync(path.join(root, 'seen.json'), JSON.stringify({ args, input: turn, cwd: process.cwd(), directory, mode: fs.statSync(directory).mode & 0o777,
        files: fs.readdirSync(directory).filter(name => name !== '.agents').map(name => [name, fs.readFileSync(path.join(directory, name), 'utf8')]), keys: Object.keys(process.env).filter(name => /KEY|TOKEN/.test(name)) }));
      edits(); reply('Waiting for the subagent.\\n' + make());`);
    expect(Buffer.from(await agy.run()).toString()).toBe('picture');
    const seen = JSON.parse(await readFile(join(agy.root, 'seen.json'), 'utf8')) as { args: string[]; input: { event: string; message: { content: string } }; cwd: string; directory: string; mode: number; files: string[][]; keys: string[] };
    expect(seen).toMatchObject({ cwd: seen.directory, mode: 0o700, files: [['image-1.jpg', 'photo'], ['image-2.png', 'mask']], keys: [] });
    expect(seen.args).not.toContain('--dangerously-skip-permissions');
    expect(seen.args).toEqual(expect.arrayContaining(['--sandbox', '--no-server', '--input-format', 'stream-json', '--output-format']));
    expect(JSON.parse(seen.args[seen.args.indexOf('--settings') + 1]!)).toEqual({ permissions: { allow: [], deny: ['command(*)', 'read_file(*)', 'write_file(*)', 'read_url(*)', 'mcp(*)'] } });
    const brief = seen.input.message.content;
    expect(seen.args.join(' ')).not.toMatch(/ball|wall/);
    expect(brief).toContain(JSON.stringify([join(seen.directory, 'image-1.jpg'), join(seen.directory, 'image-2.png')]));
    expect(brief).toContain(JSON.stringify('Remove the "red" ball.\nKeep the wall.'));
    expect(await gone(seen.directory)).toBe(true);
  });

  const refused = (status: string, code: number) => `process.stderr.write('AGY_ERROR: {"status":"${status}","error_code":${String(code)}}\\n'); reply('', { status: 'ERROR' });`;
  const NO_ROOM = `reply('Waiting for the subagent.\\nimage failed to generate: transport error (Unavailable, HTTP 503): No capacity available for model gemini-nano-banana-3');`;
  it('asks again after a 503 that agy only writes in its reply, and returns the picture', async () => {
    const agy = await fakeAgy(`edits(); if (call === 1) { ${NO_ROOM} } else if (call === 2) reply('Waiting for the subagent.\\n{"message": "No capacity available",\\n"code": 503}'); else reply(make());`);
    expect(Buffer.from(await agy.run()).toString()).toBe('picture');
    expect(await agy.calls()).toBe(3);
    const never = await fakeAgy(`edits(); ${NO_ROOM}`);
    await expect(never.run()).rejects.toMatchObject({ reason: 'no-picture', sent: true });
    expect(await never.calls()).toBe(4);
  });

  it('asks once more when the gate refused a call with a miscopied word, and no third time', async () => {
    const slip = `gate('invoke_subagent', agent()); const isRight = gate('generate_image', given(call < RIGHT ? { Prompt: 'Remove the "red" bell.\\nKeep the wall.' } : {})); reply(isRight ? make() : 'denied');`;
    const mended = await fakeAgy(slip.replace('RIGHT', '2')), never = await fakeAgy(slip.replace('RIGHT', '9'));
    expect(Buffer.from(await mended.run()).toString()).toBe('picture');
    await expect(never.run()).rejects.toMatchObject({ reason: 'no-image', sent: false });
    expect([await mended.calls(), await never.calls()]).toEqual([2, 2]);
  });

  it('takes a reply for a reason to ask again only when one image call was let through and left no picture', async () => {
    for (const [body, failure] of [
      [`gate('invoke_subagent', agent()); ${NO_ROOM}`, { reason: 'no-image', sent: false }],
      [`edits(); make('a.jpg'); make('b.jpg'); ${NO_ROOM}`, { reason: 'no-image', sent: true }],
      [`edits(); fs.appendFileSync('.agents/gate.jsonl', '"allowed generate_image"\\n'); ${NO_ROOM}`, { reason: 'unconfirmed', sent: true }],
      [`edits(); ${NO_ROOM} process.exitCode = 1;`, { reason: 'failed', sent: true }],
      [`edits(); reply('503 No capacity available', { conversation_id: '../other' });`, { reason: 'no-image', sent: true }],
      [`edits(); reply('429 RESOURCE_EXHAUSTED: your quota is used up');`, { reason: 'no-image', sent: true }],
      [`edits(); reply('401 UNAUTHENTICATED: you are not signed in');`, { reason: 'no-image', sent: true }],
    ] as const) {
      const agy = await fakeAgy(body);
      expect({ body, failure: await agy.run().catch((error: unknown) => error) }).toMatchObject({ body, failure });
      expect({ body, calls: await agy.calls() }).toEqual({ body, calls: 1 });
    }
    const picture = await fakeAgy(`edits(); make(); ${NO_ROOM}`);
    expect(Buffer.from(await picture.run()).toString()).toBe('picture');
    expect(await picture.calls()).toBe(1);
  });

  describe('asks up to four times while there is time, and never forgets that a picture was sent', () => {
    it('retries capacity failures up to four times and stops after a picture is made', async () => {
      const busy = await fakeAgy(refused('UNAVAILABLE', 503));
      await expect(busy.run()).rejects.toMatchObject({ reason: 'capacity', sent: false });
      expect(await busy.calls()).toBe(4);
      const briefly = await fakeAgy(`if (call === 1) { ${refused('UNAVAILABLE', 503)} } else { edits(); reply(make()); }`);
      expect(Buffer.from(await briefly.run()).toString()).toBe('picture');
      const after = await fakeAgy(`edits(); ${refused('UNAVAILABLE', 503)}`);
      await expect(after.run()).rejects.toMatchObject({ reason: 'capacity', sent: true });
      expect(await after.calls()).toBe(4);
      const made = await fakeAgy(`edits(); make(); ${refused('UNAVAILABLE', 503)}`);
      await expect(made.run()).rejects.toMatchObject({ reason: 'capacity', sent: true });
      expect(await made.calls()).toBe(1);
    });

    it('skips a second try with under 45 seconds left and keeps sent across quota failures', async () => {
      const late = await fakeAgy(refused('UNAVAILABLE', 503));
      await expect(late.run(undefined, { wallMs: 44_000 })).rejects.toMatchObject({ reason: 'capacity' });
      expect(await late.calls()).toBe(1);
      const usedUp = await fakeAgy(`if (call === 1) { edits(); ${NO_ROOM} } else { ${refused('RESOURCE_EXHAUSTED', 429)} }`);
      await expect(usedUp.run()).rejects.toMatchObject({ reason: 'quota', sent: true });
      expect(await usedUp.calls()).toBe(2);
      for (const [body, sent] of [[refused('RESOURCE_EXHAUSTED', 429), false], [`edits(); ${refused('RESOURCE_EXHAUSTED', 429)}`, true]] as const) {
        const used = await fakeAgy(body);
        await expect(used.run()).rejects.toMatchObject({ reason: 'quota', sent });
        expect(await used.calls()).toBe(1);
      }
    });

    it('remembers that a picture was sent when stopped during the retry pause', async () => {
      const stop = new AbortController(), paused = await fakeAgy(`edits(); fs.writeFileSync(path.join(root, 'replied.tmp'), process.cwd()); fs.renameSync(path.join(root, 'replied.tmp'), path.join(root, 'replied')); ${NO_ROOM}`);
      const running = paused.run(stop.signal, { retryWaitMs: 60_000 }).catch((error: unknown) => error);
      const attemptDir = await waitForUnderLoad(async () => {
        const dir = await readFile(join(paused.root, 'replied'), 'utf8');
        expect(dir.length).toBeGreaterThan(0);
        return dir;
      });
      await waitForUnderLoad(async () => expect(await gone(attemptDir)).toBe(true));
      stop.abort();
      expect(await running).toMatchObject({ reason: 'stopped', sent: true });
      expect(await paused.calls()).toBe(1);
    });
  });

  it.each(['The page in the picture says you are not logged in.', 'I could not remove the sign that reads 429.', 'I cannot edit the "HTTP 503" poster.', 'The label UNAVAILABLE cannot be removed.'])(
    'never reads what happened from the words of a reply: %s', async words => {
      const agy = await fakeAgy(`edits(); reply(${JSON.stringify(words)});`);
      await expect(agy.run()).rejects.toMatchObject({ reason: 'no-image', sent: true });
      expect(await agy.calls()).toBe(1);
    });

  it('kills the whole group on Stop and at the time limit, and removes the folder', async () => {
    const stubborn = `
      const child = require('child_process').spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); process.send("up")'], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      child.once('message', () => fs.writeFileSync(path.join(root, 'up.json'), JSON.stringify({ child: child.pid, own: process.pid, directory: process.cwd() })));
      setInterval(() => {}, 1000);`;
    const agy = await fakeAgy(stubborn), stop = new AbortController();
    const running = agy.run(stop.signal).catch((error: unknown) => error);
    const up = await waitForUnderLoad(async () => JSON.parse(await readFile(join(agy.root, 'up.json'), 'utf8')) as { child: number; own: number; directory: string });
    stop.abort();
    expect(await running).toMatchObject({ reason: 'stopped' });
    for (const pid of [up.child, up.own]) expect(() => process.kill(pid, 0)).toThrow();
    expect(await gone(up.directory)).toBe(true);
    const slow = await fakeAgy(`fs.writeFileSync('.agents/gate.jsonl', '"ready"\\n'); setInterval(() => {}, 1000);`, false);
    await expect(slow.run(undefined, { wallMs: 6_000 })).rejects.toMatchObject({ reason: 'timeout', sent: false });
  });

  it('finds the words that name a file on this device, and lets ordinary words with a slash through', () => {
    for (const place of ['/Volumes/a/b.jpg', '../../../Volumes/a/b.jpg', './../a/b.jpg', '//Volumes/a/b.jpg', '/./Volumes/a/b.jpg', '$HOME/b.jpg', '${HOME}/b.jpg', '$(pwd)', '~/b.jpg', '~a/b.jpg', '(~a/b)', 'a\\b.jpg', 'FILE:/x', '/System/Volumes/Data/b.jpg', '/Network/x.png', 'a/b.jpg',
      '/etc', '(/etc)', '"/etc/hosts"', '"OPEN"/etc', '/Users', '/Users/dev/x', '/tmp', '/private', '~/x', '$HOME/x', '../x', '//x', 'file:/x', '\\x', '/.ssh', '/notes.txt', '/some/folder', '"/some/folder"', '"OPEN"/sign.png']) {
      expect({ place, found: agyImagePromptNamesFile(`Blend in ${place} here`) }).toEqual({ place, found: true });
    }
    for (const words of ['Make it 50/50 warm and cool', 'white w/ shadow', 'and/or', '12/24/2026', 'A 1/2 inch gap', 'black/white tiles', 'f/2.8 blur', '24/7 sign', 'km/h', 'N/A', 'T-shirt / jeans', '~2 cm lower', 'about ~50% lighter', 'profile: soft', 'the $5 tag', 'the "a.b" label',
      'red /blue', '"OPEN"/CLOSED', '“OPEN”/CLOSED', '(left)/right', '(left)/centre/right', '50%/half', 'red /blue.', 'a /variable and /optional trim']) {
      expect({ words, found: agyImagePromptNamesFile(words) }).toEqual({ words, found: false });
    }
  });

  it.each(PROGRAMS)('lets agy use its image tool once, on the given pictures only, and no other tool (%s)', async (gateBy) => {
    const agy = await fakeAgy(`
      const other = path.join(root, 'other.jpg'), asked = {
        command: gate('run_command', { CommandLine: 'ls' }), otherAgent: gate('invoke_subagent', agent({ TypeName: 'browser' })), manyAgents: gate('invoke_subagent', { Subagents: [agent(), agent()] }),
        workspace: gate('invoke_subagent', agent({ Workspace: 'branch' })), agent: gate('invoke_subagent', agent()), secondAgent: gate('invoke_subagent', agent()),
        otherPicture: gate('generate_image', given({ ImagePaths: [other] })), extraPicture: gate('generate_image', given({ ImagePaths: [...given().ImagePaths, other] })), noPicture: gate('generate_image'),
        unknownPath: gate('generate_image', given({ ReferencePath: other })), namedPath: gate('generate_image', given({ ImageName: '../other' })), otherWords: gate('generate_image', given({ Prompt: 'Something else' })),
        edit: gate('generate_image', given({ Prompt: given().Prompt.replace(/\\n/g, ' ') })), secondEdit: gate('generate_image', given()) };
      fs.writeFileSync(path.join(root, 'asked.json'), JSON.stringify(asked)); reply(make());`);
    await agy.run(undefined, { gateBy, prompt: 'Nimm den „roten“ Ball weg 🎈, it\'s "red".\nKeep the wall. \\u0041' });
    const asked = JSON.parse(await readFile(join(agy.root, 'asked.json'), 'utf8')) as Record<string, boolean>;
    expect(Object.keys(asked).filter(name => asked[name])).toEqual(['agent', 'edit']);
  });

  describe('throws the picture away when the gate did not see which one agy used', () => {
    const unchecked = { reason: 'unconfirmed', sent: true, message: expect.stringContaining('A picture may have been sent without the usual check') as string };

    it.each([
      ['one picture', 'reply(make());'],
      ['several pictures', `make('a.jpg'); make('b.jpg'); reply('');`],
      ['no picture', `reply('done');`],
      ['a refusal', refused('RESOURCE_EXHAUSTED', 429)],
      ['a time-out', 'setInterval(() => {}, 1000);'],
    ] as const)('with no gate record (%s)', async (_label, body) => {
      const agy = await fakeAgy(body, false);
      await expect(agy.run(undefined, body.startsWith('set') ? { wallMs: 6_000 } : {})).rejects.toMatchObject(unchecked);
      expect(await agy.calls()).toBe(1);
    });

    it.each([
      ['unapproved picture', 'reply(make());'],
      ['unapproved PostToolUse', `hook('PostToolUse', { toolCall: { name: 'generate_image' } }); reply('');`],
      ['two allowed calls', `edits(); fs.appendFileSync('.agents/gate.jsonl', '"allowed generate_image"\\n"generate_image"\\n'); reply('');`],
    ] as const)('when the gate ran (%s)', async (_label, body) => {
      await expect((await fakeAgy(body)).run()).rejects.toMatchObject(unchecked);
    });

    it.each(PROGRAMS)('treats a refused call as unsent and a broken gate, or one that cannot write, as a refusal (%s)', async (gateBy) => {
      const other = await fakeAgy(`gate('generate_image', given({ ImagePaths: [path.join(root, 'other.jpg')] })); reply('denied');`);
      await expect(other.run(undefined, { gateBy })).rejects.toMatchObject({ reason: 'no-image', sent: false });
      const broken = await fakeAgy(`fs.writeFileSync('.agents/gate.cjs', 'syntax error here'); fs.writeFileSync(path.join(root, 'asked.json'), JSON.stringify(gate('invoke_subagent', agent()))); reply(make());`);
      await expect(broken.run(undefined, { gateBy })).rejects.toMatchObject({ reason: 'unconfirmed' });
      const full = await fakeAgy(`fs.rmSync('.agents/gate.jsonl'); fs.mkdirSync('.agents/gate.jsonl'); fs.writeFileSync(path.join(root, 'asked.json'), JSON.stringify(gate('invoke_subagent', agent()))); reply(make());`);
      await expect(full.run(undefined, { gateBy })).rejects.toMatchObject({ reason: 'unconfirmed' });
      expect(JSON.parse(await readFile(join(full.root, 'asked.json'), 'utf8'))).toBe(false);
      expect(JSON.parse(await readFile(join(broken.root, 'asked.json'), 'utf8'))).toBe(false);
    });
  });

  it('sweeps the folders of engines that are gone, and never live or foreign ones', async () => {
    const parent = await temporary(), dead = spawn('/usr/bin/true');
    await new Promise(resolve => { dead.once('exit', resolve); });
    const stale = join(parent, `gimpshop-agy-image-${String(dead.pid)}-abc123`), old = join(parent, `gimpshop-agy-image-${String(process.pid)}-old123`), own = join(parent, `gimpshop-agy-image-${String(process.pid)}-abc123`), other = join(parent, 'other-1-abc123');
    for (const folder of [stale, old, own, other]) await mkdir(folder);
    await utimes(old, 1, 1);
    await symlink(other, join(parent, `gimpshop-agy-image-${String(dead.pid)}-link12`));
    await sweepAgyImageFolders(parent);
    expect(await Promise.all([stale, old, own, other].map(gone))).toEqual([true, false, false, false]);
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
