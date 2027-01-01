/**
 * The desk host: a process of its own that runs the jobs of the Python desk for the Mac app. desktop/scripts/buildDeskHost.mjs makes one file of it, and the
 * app starts that with the folder of its jobs and the time at which the app itself began. It has no key and no way to the network; what it needs of either it asks for (hostWire.ts).
 */
import type { DesktopDeskLack } from '@/lib/platform/host/desktopBridgeContract';

import { lacksDesk } from '../../desktop/scripts/pydesk/lockedPython';
import { lateTools } from '../../desktop/scripts/pydesk/deskToolsPort';
import { deskToolsName } from '../../desktop/scripts/askHarness/pyDeskToolsName';
import { boxesOverWire } from './boxWords';
import { openDeskJobs, takeFolder } from './deskJobs';
import { askOverWire, deskHostEnv, type FromHost, type ToHost } from './hostWire';

const leaveWith = (why: string): never => { process.stderr.write(`${why}\n`); process.exit(1); };

/** A key that was left in here by mistake shows at the first start, and not when something has read it. All else that is not needed goes. */
function cleanEnvironment(): void {
  const keys = Object.keys(process.env).filter((name) => /key|token|secret|passw|credential/iu.test(name));
  if (keys.length) leaveWith(`The desk host starts with no key in its environment, and there is ${keys.join(', ')}.`);
  const kept = deskHostEnv(process.env);
  for (const name of Object.keys(process.env)) if (!Object.hasOwn(kept, name)) Reflect.deleteProperty(process.env, name);
  Object.assign(process.env, kept);
}

/** Nothing in here needs a connection, so whatever tries to make one gets an error. The Python has a lock of its own, from the system. */
function shutNetwork(): void {
  const no = (): never => { throw new Error('The desk host makes no connection.'); };
  const shut = (owner: object, ...names: readonly string[]): void => { for (const name of names) if (name in owner) Object.defineProperty(owner, name, { value: no, writable: false, configurable: false }); };
  const { Server, Socket } = process.getBuiltinModule('node:net'), { Socket: Datagrams } = process.getBuiltinModule('node:dgram'), names = process.getBuiltinModule('node:dns');
  shut(Socket.prototype, 'connect');
  shut(Server.prototype, 'listen');
  shut(Datagrams.prototype, 'bind', 'connect', 'send');
  for (const owner of [names, names.promises, names.Resolver.prototype, names.promises.Resolver.prototype]) shut(owner, ...Object.getOwnPropertyNames(owner).filter((name) => /^(?:lookup|resolve|reverse)/u.test(name)));
  shut(globalThis, 'fetch', 'WebSocket', 'EventSource');
}

/** The app speaks with a process of Electron's over `parentPort`, and a script with a forked one over `process.send`. */
function channelToParent(hear: (message: unknown) => void, onGone: () => void): (message: FromHost) => void {
  const { parentPort: port } = process as unknown as { readonly parentPort?: { readonly postMessage: (message: unknown) => void; readonly on: (event: 'message' | 'close', listener: (event: { readonly data: unknown }) => void) => void } };
  if (port) {
    port.on('message', ({ data }) => { hear(data); });
    port.on('close', onGone);
    return (message) => { port.postMessage(message); };
  }
  if (!process.send || !process.connected) return leaveWith('The desk host is started by the app, which speaks with it over a channel.');
  process.on('message', (message) => { hear(message); });
  process.once('disconnect', onGone);
  return (message) => { if (process.connected) process.send!(message, undefined, undefined, () => undefined); };
}

const lacks = (): DesktopDeskLack | null => (lacksDesk() === null ? null : process.platform === 'darwin' ? 'python' : 'lock');

cleanEnvironment();
shutNetwork();
const root = process.argv[2] ?? leaveWith('The desk host needs the folder of its jobs.');
if (!await takeFolder(root)) leaveWith('Another desk host works in this folder already.');
const post = channelToParent((heard) => {
  const message = (typeof heard === 'object' && heard !== null ? heard : {}) as ToHost;
  if (message.is === 'call') { const { call, given, n } = message; void jobs.call(call, given).then((reply) => { post({ is: 'reply', n, reply }); }); }
  else if (message.is === 'said') asker.said(message);
  else if (message.is === 'boxed') boxes.boxed(message);
  else if (message.is === 'end') void end();
  // From an app of another version, perhaps. Whoever waits for an answer gets one, and the jobs go on.
  else post({ is: 'reply', n: Number((message as { readonly n?: unknown }).n ?? -1), reply: { ok: false, code: 'bad-request', why: 'The desk host does not know such a message.' } });
}, () => { void end(); });
const asker = askOverWire(post), boxes = boxesOverWire(post);
const jobs = openDeskJobs({
  root, lacks, since: Number(process.argv[3] ?? 0), askFor: asker.of, onRow: (id, row, at) => { post({ is: 'row', id, at, row }); },
  // The command line's own tools, on this loop: while one of them works nothing else here does. The finder by words is not among them.
  openTools: (masks) => lateTools(deskToolsName(), async () => (await import('../../desktop/scripts/askHarness/pyDeskTools')).deskTools(masks, null, boxes.open)),
});
let ending: Promise<void> | null = null;
function end(): Promise<void> { return ending ??= jobs.leave().finally(() => { process.exit(0); }); }

await jobs.endLeft();
post({ is: 'ready', lacks: lacks(), cutOff: jobs.cutOff });
