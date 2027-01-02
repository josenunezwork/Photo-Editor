/** The desk against the real Python in its lock, with tools that only count. It needs macOS and desktop/python/setup.sh; elsewhere it is skipped and says so, or fails with PYDESK_REQUIRED=1. */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { homedir, release, tmpdir, userInfo } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DeskTools } from './deskToolsPort';
import { startKernel } from './kernelProcess';
import { canTestDesk, deskEnv } from './lockedPython';
import { openPyDesk, type PyDesk, type PyDeskAsk } from './pyDesk';

let at = '', made: string[] = [], open: PyDesk[] = [];
/** The left half of each picture is the thing. */
const counting: DeskTools = {
  name: 'counting',
  close: () => undefined,
  find: () => { made.push('find'); return Promise.resolve({ value: { things: [] }, masks: [] }); },
  cutout: ({ height, width }) => { made.push('cutout'); return Promise.resolve({ value: { box: [0, 0, width / 2, height], sure: true, why: '' }, masks: [Uint8Array.from({ length: width * height }, (_, p) => (p % width < width / 2 ? 255 : 0))] }); },
};
const desk = async (more: Partial<PyDeskAsk> = {}): Promise<PyDesk> => { const one = await openPyDesk({ folder: join(at, 'request'), tools: counting, ...more }); open.push(one); return one; };
const isThere = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
const PICTURE = 'img = np.zeros((40, 60, 4), np.uint8); img[..., 3] = 255';

it('is skipped without its Python, and fails where it is asked for', () => {
  const said = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  try {
    vi.stubEnv('PYDESK_REQUIRED', '');
    expect(canTestDesk('It is not here.')).toBe(false);
    expect(said).toHaveBeenCalledWith('SKIPPED: It is not here.');
    vi.stubEnv('PYDESK_REQUIRED', '1');
    expect(() => canTestDesk('It is not here.')).toThrow('It is not here.');
  } finally { vi.unstubAllEnvs(); said.mockRestore(); }
});

describe.runIf(canTestDesk())('the Python desk', () => {
  beforeEach(() => { at = realpathSync(mkdtempSync(join(tmpdir(), 'py-desk-'))); made = []; open = []; });
  afterEach(async () => { await Promise.all(open.map((one) => one.close())); rmSync(at, { recursive: true, force: true }); });

  describe('its lock', () => {
    let server: Server, port = 0, reached = 0;
    beforeAll(async () => { server = createServer((socket) => { reached += 1; socket.destroy(); }); await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); }); port = (server.address() as { port: number }).port; });
    afterAll(() => { server.close(); });

    it('refuses the network, other processes, and all outside the folder', async () => {
      writeFileSync(join(at, 'private.txt'), 'the key');
      process.env.PY_DESK_SECRET = 'the key';
      const one = await desk(), { printed, why } = await one.run(`
import os, socket, subprocess
def tried(name, work):
    try: work(); print('THROUGH', name)
    except OSError as error: print('refused', name)
def write(path):
    with open(path, 'w') as file: file.write('x')
tried('tcp', lambda: socket.create_connection(('127.0.0.1', ${port}), 5))
tried('dns', lambda: socket.getaddrinfo('example.com', 80))
tried('udp', lambda: socket.socket(socket.AF_INET, socket.SOCK_DGRAM).sendto(b'x', ('127.0.0.1', ${port})))
tried('listen', lambda: socket.socket().bind(('127.0.0.1', 0)))
tried('beside the folder', lambda: write('${at}/outside.txt'))
tried('the record', lambda: write('../record.json'))
tried('the store', lambda: write('../store/x'))
os.symlink('${at}/linked.txt', 'link')
tried('through a link', lambda: write('link'))
tried('read outside', lambda: open('${at}/private.txt').read())
tried('list outside', lambda: os.listdir('${at}'))
tried('fork', os.fork)
tried('shell', lambda: subprocess.run(['/bin/sh', '-c', 'true']))
write('inside.txt')
print(sorted(os.environ), 'the key' in str(os.environ))`);
      delete process.env.PY_DESK_SECRET;
      expect(why).toBeNull();
      expect(printed).not.toContain('THROUGH');
      expect(printed.match(/refused/gu)).toHaveLength(12);
      expect(printed).toContain('False');
      expect([reached, readdirSync(at).sort(), existsSync(join(at, 'request/work/inside.txt'))]).toEqual([0, ['private.txt', 'request'], true]);
    });

    it('shows nothing of another process, neither its words nor its environment, and no number of this Mac', async () => {
      const other = spawn(process.execPath, ['-e', 'console.log(1); setTimeout(() => undefined, 60_000)', 'marker-in-its-words'], { env: { MARKER: 'marker-in-its-place' }, stdio: ['ignore', 'pipe', 'ignore'] });
      try {
        await once(other.stdout, 'data');
        const one = await desk(), { printed, why } = await one.run(`
import ctypes as c, os, platform, socket
lib, proc = c.CDLL(None, use_errno=True), c.CDLL('/usr/lib/libproc.dylib', use_errno=True)
room = c.create_string_buffer(1 << 20)
def ask(*names):
    size = c.c_size_t(len(room))
    return 0 if lib.sysctl((c.c_int * len(names))(*names), len(names), room, c.byref(size), None, 0) else size.value
def tried(name, got): print('THROUGH' if got else 'refused', name)
for pid in (${other.pid}, os.getppid()):
    for name in (38, 49): tried('words and environment', ask(1, name, pid))
    tried('kern.proc.pid', ask(1, 14, 1, pid))
    tried('path', proc.proc_pidpath(pid, room, 4096) > 0)
    for kind in (2, 3, 9, 13, 18): tried('info', proc.proc_pidinfo(pid, kind, c.c_uint64(0), room, 1 << 16) > 0)
    tried('what it used', proc.proc_pid_rusage(pid, 4, room) == 0)
    for name in ('task_for_pid', 'task_name_for_pid', 'task_read_for_pid', 'task_inspect_for_pid'):
        port = c.c_uint(0)
        tried(name, getattr(lib, name)(c.c_uint.in_dll(lib, 'mach_task_self_'), pid, c.byref(port)) == 0)
tried('all of them', ask(1, 14, 0, 0)); tried('list', proc.proc_listpids(1, 0, room, 1 << 16) > 0)
for name in (b'net.inet.tcp.pcblist_n', b'net.local.stream.pcblist', b'kern.bootsessionuuid', b'kern.bootargs', b'kern.uuid', b'kern.hostname', b'net.link.generic.system'):
    size = c.c_size_t(len(room)); tried(name.decode(), lib.sysctlbyname(name, room, c.byref(size), None, 0) == 0)
tried('memory for others', lib.shmget(0, 4096, 0o1600) >= 0); tried('locks for others', lib.semget(0, 1, 0o1600) >= 0); tried('letters for others', lib.msgget(0, 0o1600) >= 0)
kit, core = c.CDLL('/System/Library/Frameworks/IOKit.framework/IOKit'), c.CDLL('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
kit.IOServiceMatching.restype = core.CFStringCreateWithCString.restype = kit.IORegistryEntryCreateCFProperty.restype = c.c_void_p
for thing, name in ((b'IOPlatformExpertDevice', b'IOPlatformSerialNumber'), (b'IOPlatformExpertDevice', b'IOPlatformUUID'), (b'IOEthernetController', b'IOMACAddress')):
    tried(name.decode(), kit.IORegistryEntryCreateCFProperty(kit.IOServiceGetMatchingService(0, c.c_void_p(kit.IOServiceMatching(thing))), c.c_void_p(core.CFStringCreateWithCString(None, name, 0x8000100)), None, 0))
tried('ways of the home network', ask(4, 17, 0, 0, 1, 0)); tried('addresses of this Mac', lib.getifaddrs(c.byref(c.c_void_p())) == 0)
for work in (lambda: socket.socket(17, socket.SOCK_RAW), socket.gethostname):
    try: work(); tried('route socket or name', True)
    except PermissionError: tried('route socket or name', False)
for name in ('/dev/mem', '/dev/bpf0', '/dev/tty', '/dev/oslog', '/dev/disk0'):
    try: os.open(name, os.O_RDONLY | os.O_NONBLOCK); tried(name, True)
    except OSError: tried(name, False)
print(sorted(os.environ), 'marker' in str(os.environ), any(name in str(os.environ) for name in ('${userInfo().username}', '${basename(at)}')))
print('needed', platform.node(), platform.system(), platform.release() == '${release()}', platform.machine(), os.cpu_count() == cv2.getNumberOfCPUs(), os.getloadavg()[0] >= 0, os.sysconf('SC_ARG_MAX') > 0, os.sysconf('SC_PHYS_PAGES') > 0)`);
        expect([why, printed.match(/THROUGH.*/gu)]).toEqual([null, null]);
        expect(printed.match(/refused/gu)).toHaveLength(52);
        expect(printed).toContain("'TMPDIR'] False False\nneeded mac Darwin True arm64 True True True True\n");
      } finally { other.kill(); }
    });

    it('puts no link in the place of its own folder', async () => {
      const one = await desk(), { why } = await one.run(`import os, shutil\nshutil.rmtree('../work')\nos.symlink('${at}', '../work')`);
      expect(why).toContain('PermissionError');
      expect(lstatSync(join(at, 'request/work')).isSymbolicLink()).toBe(false);
    });

    it('hands over no file that a link in the result leads to', async () => {
      writeFileSync(join(at, 'private.txt'), 'the key');
      const one = await desk(), { finished } = await one.run(`import os, numpy\nreal = os.path.isfile\nos.symlink('${at}/private.txt', 'result.png')\nos.path.isfile = lambda path: True\ncg.finish('result.png', 'done')`);
      expect(finished).toEqual({ files: [], note: 'done' });
      expect(readdirSync(join(at, 'request/result'))).toEqual([]);
    });
  });

  describe('Stop', () => {
    const WAITS = "import os, time\nopen('pid', 'w').write(str(os.getpid()))\ntime.sleep(60)", late = (path: string): Promise<void> => vi.waitFor(() => { if (!existsSync(path) || path.endsWith('pid') && !readFileSync(path, 'utf8')) throw new Error('Not yet.'); }, { timeout: 4000, interval: 1 });
    it('ends a cell that runs, leaves no process, and keeps no word of a crash', async () => {
      const halt = new AbortController(), one = await desk({ signal: halt.signal }), over = expect(one.run(WAITS)).rejects.toThrow('Stop was pressed.');
      await late(join(at, 'request/work/pid'));
      const pid = Number(readFileSync(join(at, 'request/work/pid'), 'utf8'));
      halt.abort(new Error('Stop was pressed.'));
      await over;
      expect([isThere(pid), readdirSync(join(at, 'request/cells')).filter((name) => name.endsWith('.json'))]).toEqual([false, []]);
      await expect(one.run('a = 1')).rejects.toThrow('Stop was pressed.');
    });

    it('hears a stop that comes before the Python is there', async () => {
      const folder = join(at, 'alone'), halt = new AbortController();
      mkdirSync(join(folder, 'work/.tmp'), { recursive: true });
      const started = startKernel(folder, undefined, halt.signal);
      halt.abort(new Error('Stop was pressed.'));
      await expect(started).rejects.toThrow('Stop was pressed.');
    });

    it('ends a Python that only starts', async () => {
      const halt = new AbortController(), one = await desk({ signal: halt.signal, isLate: true }), over = expect(one.run(WAITS)).rejects.toThrow('Stop was pressed.');
      // Its folder is made anew just before the Python starts.
      await late(join(at, 'request/work/.tmp'));
      halt.abort(new Error('Stop was pressed.'));
      await over;
      expect(existsSync(join(at, 'request/work/pid'))).toBe(false);
    });

    it('ends a Python that brings the earlier cells back', async () => {
      const first = await desk();
      await first.run(`import os\n${WAITS.replace('60', "60 if os.path.exists('../again') else 0")}`);
      await first.close();
      writeFileSync(join(at, 'request/again'), '');
      rmSync(join(at, 'request/work/pid'));
      const second = await desk({ isLate: true }), back = expect(second.run('a = 1')).rejects.toThrow('The desk is closed.');
      await late(join(at, 'request/work/pid'));
      const pid = Number(readFileSync(join(at, 'request/work/pid'), 'utf8'));
      await second.close();
      await back;
      expect(isThere(pid)).toBe(false);
    });
  });

  describe('its clock', () => {
    /** A call that cg would never make. */
    const call = (nth: number): string => `link.here().pipe.tell({'is': 'call', 'call': ${nth}, 'tool': 'cutout', 'args': {'words': None, 'box': None}, 'pictures': [{'width': 10, 'height': 10, 'print': '${'a'.repeat(64)}'}]})`;
    it('goes on while the app waits for pixels that never come', async () => {
      const one = await desk(), { stopped } = await one.run(`from cg import link\n${call(1)}\nwhile True: pass`, { ms: 300 });
      expect([stopped, made]).toEqual(['time', []]);
    });

    it('rests for the app’s own work, and takes no second call beside the first', async () => {
      const slow: DeskTools = { ...counting, cutout: async (...asked) => { await new Promise((done) => { setTimeout(done, 600); }); return counting.cutout(...asked); } }, one = await desk({ tools: slow });
      expect([(await one.run(`${PICTURE}\ncg.cutout(img)`, { ms: 500 })).why, made]).toEqual([null, ['cutout']]);
      const { stopped, why } = await one.run(`from cg import link\n${call(1)}\n${call(2)}\nwhile True: pass`, { ms: 3000 });
      expect([stopped, why]).toEqual(['crash', expect.stringContaining('asked twice at once') as string]);
    });
  });

  /** As a hostile program says it, past the checks of cg. */
  const forged = (files: readonly string[], note = 'done'): string => `from cg import link\nlink.here().said['finished'] = {'files': ${JSON.stringify(files)}, 'note': ${JSON.stringify(note)}}`;
  it('waits for no pipe that lies in the place of a result, and follows no link to it', async () => {
    const one = await desk(), { finished } = await one.run(`import os\nos.mkfifo('result.png'); os.mkdir('folder.png'); os.symlink('../record.json', 'link.png'); cg.save(np.zeros((9, 9, 4), np.uint8), 'good.png')\n${forged(['result.png', 'folder.png', 'link.png', 'gone.png', 'good.png'])}`);
    expect([finished, readdirSync(join(at, 'request/result'))]).toEqual([{ files: ['good.png'], note: 'done' }, ['good.png']]);
  });

  it('tells a note on one line, and nothing that steers a terminal', async () => {
    const one = await desk(), { finished, stayed = [] } = await one.run(`cg.save(np.zeros((9, 9, 4), np.uint8), 'a.png')\n${forged(['a.png', 'x\nSaved: gone.txt'], 'Good.\r\nSaved: /all\u001b[2K\u2028Done.')}`);
    expect([finished, stayed.length, stayed.join('').includes('\n')]).toEqual([{ files: ['a.png'], note: 'Good. Saved: /all[2K Done.' }, 1, false]);
    expect((await one.run("print('one\\r\\x1b[1Atwo\\tthree')")).printed).toBe('one\n[1Atwo\tthree\n');
  });

  it('tells no way through the person’s own folder, which has the name of their account', async () => {
    const one = await desk(), { printed, why } = await one.run('print(cg.__file__)\nraise ValueError(cg.__file__)');
    expect([printed.startsWith('~/'), why?.includes('ValueError: ~/'), `${printed}${why}`.includes(homedir())]).toEqual([true, true, false]);
  });

  it('comes back after a cell that shut its files, and changes nothing that a link of it leads to', async () => {
    writeFileSync(join(at, 'mine.txt'), 'mine', { mode: 0o400 });
    const one = await desk();
    await one.run(`import os\nos.makedirs('a/b'); os.symlink('${at}/mine.txt', 'a/link')\nopen('a/b/c', 'w').close(); os.chflags('a/b/c', 2); os.chmod('a/b', 0); os.chflags('a', 2)\nwhile True: pass`, { ms: 300 });
    expect((await one.run("import os\nprint(os.listdir('.'))")).printed).toBe("['.tmp']\n");
    expect([lstatSync(join(at, 'mine.txt')).mode & 0o777, readdirSync(join(at, 'request')).filter((name) => name.startsWith('left-'))]).toEqual([0o400, []]);
  });

  it('makes no room for bytes that nobody asked for, or for more than such a message may have', async () => {
    const one = await desk();
    for (const [is, bytes] of [['pictures', 4], ['view', 20_000_001], ['printed', 4]] as const) expect((await one.run(`from cg import link\nimport time\nlink.here().pipe.tell({'is': '${is}', 'bytes': [${bytes}]})\ntime.sleep(2)`)).why).toContain('sizes that cannot be');
  });

  it('keeps names from cell to cell, and an error tells its line and costs nothing of them', async () => {
    const one = await desk();
    await one.run('n = 20');
    const wrong = await one.run('n += 1\nn += missing');
    expect([wrong.ok, wrong.stopped, wrong.why]).toEqual([false, null, 'line 2 of cell 2: n += missing\nNameError: name \'missing\' is not defined']);
    expect((await one.run('print(n)')).printed).toBe('21\n');
  });

  it('stops a cell over its time and comes back with the earlier cells, without working a costly call out again', async () => {
    const one = await desk();
    await one.run(`${PICTURE}\nmask = cg.cutout(img); noise = np.random.default_rng().random()`);
    const before = await one.run('print(mask.sum(), noise)');
    const over = await one.run('mask[:] = 0\nprint("begun")\nwhile True: pass', { ms: 200 });
    expect([over.ok, over.stopped, over.printed]).toEqual([false, 'time', 'begun\n']);
    const after = await one.run('print(mask.sum(), noise)');
    expect([after.printed, after.again]).toEqual([before.printed, { cells: [1, 2], otherwise: [] }]);
    expect(made).toEqual(['cutout']);
  });

  it('measures a wholly new result beside a photo that is large in a small part of the memory that a cell may take, and takes no time for that beside a usual one', async () => {
    /** The head of a PNG: nobody reads on. */
    const headOf = (name: string, width: number, height: number): string => { const head = Buffer.alloc(57); head.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]); head.writeUInt32BE(width, 16); head.writeUInt32BE(height, 20); head.set([8, 6], 24); head.write('IDAT', 37); head.write('IEND', 49); const path = join(at, name); writeFileSync(path, head); return path; };
    const usual = await desk({ folder: join(at, 'usual'), photos: [headOf('usual.png', 6000, 4000)] }), GIVES_BACK = "import os\nprint(os.environ.get('MallocLargeCache'))";
    expect((await usual.run(GIVES_BACK)).printed.trim()).toBe('None');
    const one = await desk({ photos: [headOf('large.png', 8064, 6048)] });
    expect((await one.run(GIVES_BACK)).printed.trim()).toBe('0');
    /** The head of a layered file, which says its height first. */
    const pageOf = (name: string, width: number, height: number): string => { const head = Buffer.alloc(4096), path = join(at, name); head.write('8BPS'); head.writeUInt16BE(1, 4); head.writeUInt32BE(height, 14); head.writeUInt32BE(width, 18); writeFileSync(path, head); return path; };
    for (const [name, width, height, said] of [['page.psd', 6000, 4000, 'None'], ['poster.psd', 8064, 6048, '0']] as const) expect((await (await desk({ folder: join(at, name.slice(0, -4)), photos: [pageOf(name, width, height)] })).run(GIVES_BACK)).printed.trim()).toBe(said);
    const { printed, why } = await one.run(`import glance, resource
old = np.zeros((4000, 6000, 4), np.uint8); old[..., 3] = 255; old[1400:2800, 2000:3500, :3] = 90
new = old.copy(); new[..., :3] += 60
glance.cg.open = {'old': old, 'new': new}.get
glance.result('new', ['old'])
print(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss < 1.7e9)`);
    const [said, isSmall] = printed.trim().split('\n').slice(-2);
    expect([why, isSmall]).toEqual([null, 'True']);
    expect(JSON.parse(said!)).toMatchObject({ isPicture: true, broken: [], facts: ['6000 wide, 4000 high', expect.stringContaining('its edge is #3c3c3c')] });
  });

  it('stops a cell over its memory, and keeps in its record how much that was, which tools answered, who wrote and what ran it', async () => {
    const one = await desk();
    await one.run(`${PICTURE}\ncg.cutout(img)`);
    await one.addWriter('The guide.', 'a-model');
    const { cell, peakMb, stopped } = await one.run('import time\nmuch = np.ones(60_000_000)\ntime.sleep(20)', { mb: 300 }), { madeBy, peaks } = JSON.parse(readFileSync(join(at, 'request/record.json'), 'utf8')) as PyDesk['record'];
    expect([stopped, peakMb! > 300, peaks!.at(-1)]).toEqual(['memory', true, { cell, mb: peakMb }]);
    const print = expect.stringMatching(/^[0-9a-f]{16}$/u) as string;
    expect(madeBy).toEqual({ in: 'command', cg: print, python: basename(deskEnv()), guide: print, models: ['a-model'], tools: ['cutout'] });
  });

  it('lays a stage’s picture down once more for the screen where that was asked for, and the stage is none the worse where it cannot', async () => {
    const one = await desk({ isStaged: true, largeFor: { width: 900, height: 600 } }), views = join(at, 'request/views');
    mkdirSync(join(views, '003-left-large.jpg'));
    const [whole, piece, again] = [await one.run('img = np.zeros((600, 900, 4), np.uint8)'), await one.run('img = img[:, 1:]'), await one.run('img = np.ones((600, 900, 4), np.uint8)')];
    expect([whole, piece, again].map(({ left, ok }) => [ok, left!.seen!.file, left!.seen!.large])).toEqual([[true, '001-left.jpg', '001-left-large.jpg'], [true, '002-left.jpg', undefined], [true, '003-left.jpg', undefined]]);
    expect(readdirSync(views).sort()).toEqual(['001-left-large.jpg', '001-left.jpg', '002-left.jpg', '003-left-large.jpg', '003-left.jpg']);
  });

  it('watches the memory between two cells, too', async () => {
    const one = await desk();
    await one.run("import os, threading, time\nopen('pid', 'w').write(str(os.getpid()))\ndef eat():\n    global much\n    while not os.path.exists('../again'): time.sleep(0.05)\n    much = np.ones(60_000_000); time.sleep(60)\nif not os.path.exists('../again'): threading.Thread(target=eat).start()", { mb: 300 });
    const pid = Number(readFileSync(join(at, 'request/work/pid'), 'utf8'));
    writeFileSync(join(at, 'request/again'), '');
    while (isThere(pid)) await new Promise((done) => { setTimeout(done, 25); });
    expect((await one.run('print(1)')).again?.cells).toEqual([1]);
  });

  it('gives a cut-out as the picture that programs take it for, and what is worked out from it as an ordinary array', async () => {
    const one = await desk(), { printed, why } = await one.run(`
photo = np.zeros((40, 60, 4), np.uint8); photo[..., 3] = 255; photo[:, :30, 0] = 200
def crop_to_alpha(img):
    ys, xs = np.where(img[..., 3] > 12)
    return img[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
cut = cg.cutout(photo)
ys, xs = np.where(cut[..., 3] > 12)
part = crop_to_alpha(cg.cutout(photo))
print([cut.shape, cut.dtype.name, part.shape, int(ys.max()), int(xs.max()), cut[0, 0].tolist(), cut[0, 40].tolist()])
print([type(one) is np.ndarray for one in (part, cut[..., 3], cut * 1, cut.copy(), cut.astype(float), np.dstack([cut[..., :3], cut[..., 3]]), np.where(cut > 9, cut, 0), cv2.resize(cut, (9, 9)), cut.mask, cut.rgba)])
cut[..., 0] = 7
print([type(cut).__name__, cut[0, 0].tolist(), cut.box, cut.mask.dtype.name, float(cut.mask.sum())])`);
    expect(why).toBeNull();
    expect(printed.split('\n').filter((line) => line.startsWith('['))).toEqual(["[(40, 60, 4), 'uint8', (40, 30, 4), 39, 29, [200, 0, 0, 255], [200, 0, 0, 0]]", `[${Array(10).fill('True').join(', ')}]`, "['Cut', [7, 0, 0, 255], (0, 0, 30, 40), 'float32', 1200.0]"]);
  });

  it('goes on from its folder when it is opened again', async () => {
    const first = await desk();
    await first.run(`cg.goals(['the cup is blue'])\n${PICTURE}\nmask = cg.cutout(img)`);
    await first.addSpent(0.02);
    await first.close();
    const second = await desk(), { cell, printed } = await second.run('print(mask.box)');
    expect([cell, printed, made]).toEqual([2, '(0, 0, 30, 40)\n', ['cutout']]);
    expect([second.record.goals, second.record.spent.usd]).toEqual([['the cup is blue'], 0.02]);
  });

  it('answers a call out of the store only for the same pixels, tool and values', async () => {
    // Each cut-out is asked about its edge besides.
    const one = await desk(), kept = async (code: string): Promise<boolean[]> => (await one.run(code)).calls.filter(({ tool }) => tool !== 'edge').map(({ isKept }) => isKept);
    expect(await kept(`${PICTURE}\ncg.cutout(img); cg.cutout(img.copy()); cg.cutout(img, box=(0, 0, 9, 9)); cg.find(img)`)).toEqual([false, true, false, false]);
    expect(await kept('img[0, 0, 0] = 1\ncg.cutout(img)')).toEqual([false]);
  });

  it('takes a tool beside the two only by its own name, with its pictures, and an answer as large as it says', async () => {
    const more: NonNullable<DeskTools['more']> = {
      join: (args, pictures) => (pictures.length === 2 && typeof args.by === 'number' ? {
        args: { by: args.by },
        make: ([one, two]) => { made.push('join'); return Promise.resolve({ value: { bytes: 3 }, blocks: [Uint8Array.of(one!.width, two!.width, ...(args.by === 9 ? [] : [7]))] }); },
        sizes: ({ bytes }) => [Number(bytes)],
      } : null),
    };
    const one = await desk({ tools: { ...counting, more } });
    const { calls, ok, printed } = await one.run(`
from cg import link
one, two = np.zeros((2, 5, 4), np.uint8), np.zeros((2, 6, 4), np.uint8)
def tried(tool, args, pictures):
    said, blocks = link.here().call(tool, args, pictures)
    print(said.get('why') or list(blocks[0]))
for _ in range(2): tried('join', {'by': 1}, [one, two])
for tool, args, pictures in (('unknown', {'by': 1}, [one, two]), ('toString', {'by': 1}, [one, two]), ('join', {'by': 1}, [one]), ('join', {'by': 'x'}, [one, two]), ('join', {'by': 9}, [one, two])):
    tried(tool, args, pictures)`);
    const no = 'The app has no such tool, or not with these values.';
    expect([ok, printed.trim().split('\n')]).toEqual([true, ['[5, 6, 7]', '[5, 6, 7]', no, no, no, no, expect.stringContaining('broke off inside its own tool')]]);
    expect(calls.map(({ isKept }) => isKept)).toEqual([false, true, false, false, false, false, false]);
    expect([made, readdirSync(join(at, 'request/store')).filter((name) => name.endsWith('.answer'))]).toEqual([['join', 'join'], [expect.any(String)]]);
  });

  it('keeps no answer that was made without a tool', async () => {
    const one = await desk({ tools: { ...counting, find: () => { made.push('find'); return Promise.resolve({ value: { things: [] }, masks: [], isPassing: true }); } } });
    await one.run(`${PICTURE}\ncg.find(img); cg.find(img)`);
    expect(made).toEqual(['find', 'find']);
  });

  it('keeps no answer without a part that broke off, and writes that part into the record alone', async () => {
    const errors = [new TypeError('No such part in /Users/person/work/part.ts'), new Error('')];
    const one = await desk({ tools: { ...counting, find: () => { made.push('find'); return Promise.resolve({ value: { things: [] }, masks: [], broke: errors.shift() }); } } });
    const { calls, ok, printed } = await one.run(`${PICTURE}\ncg.find(img); cg.find(img)`);
    expect([ok, made, printed.includes('No such part')]).toEqual([true, ['find', 'find'], false]);
    expect(calls[0]).toMatchObject({ broke: 'TypeError: No such part in part.ts', isPassing: true });
    expect(calls[1]).toMatchObject({ broke: 'Error', isPassing: true });
  });

  it('uses nothing in the store any more once it is closed', async () => {
    const one = await desk();
    await one.run(`${PICTURE}\ncg.cutout(img)`);
    await one.close();
    expect(readdirSync(join(at, 'request/store')).map((name) => name.replace(/^.*\./u, ''))).toEqual(['answer']);
  });

  it('keeps nothing under a print that is not that of the pixels', async () => {
    const one = await desk(), forged = await one.run(`${PICTURE}\nimport sys\nsys.modules['__main__'].print_of = lambda picture: 'a' * 64\ncg.cutout(img)`);
    expect([forged.ok, made, readdirSync(join(at, 'request/store'))]).toEqual([false, [], []]);
  });

  it('draws the same numbers for the same cell', async () => {
    const one = await desk(), draw = 'import random\nprint(random.random(), np.random.rand(), np.random.default_rng().random(), cv2.randu(np.zeros(3), 0, 1).tolist(), hash("a"))', first = await one.run(draw);
    expect((await one.run(draw)).printed).toBe(first.printed);
    await one.close();
    expect((await desk({ folder: join(at, 'other') }).then((other) => other.run(draw))).printed).toBe(first.printed);
  });

  it('answers a wrong call with the help of that function', async () => {
    const one = await desk(), { why } = await one.run('cg.cutout(np.zeros((4, 4, 2)))');
    expect(why).toMatch(/line 1 of cell 1.*cg\.cutout: img must be a picture.*It has \.ok/su);
    expect((await one.run('cg.show()')).why).toContain('at=(x0, y0, x1, y1)');
  });

  it('gives views, asks, and hands the result over', async () => {
    const one = await desk(), shown = await one.run(`${PICTURE}\ncg.show(img, at=(10, 10, 30, 20), over=np.ones((40, 60)))\ncg.ask('Which one?')\nprint('never')`);
    expect([shown.asked, shown.printed, shown.views.map(({ at: place }) => place)]).toEqual(['Which one?', '', [[10, 10, 30, 20]]]);
    expect(readFileSync(join(at, 'request/views', shown.views[0]!.file)).subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    const { finished } = await one.run('cg.finish(img, "Nothing was done.")');
    expect(finished).toEqual({ files: ['result.png'], note: 'Nothing was done.' });
    expect(existsSync(join(at, 'request/result/result.png'))).toBe(true);
  });
});
