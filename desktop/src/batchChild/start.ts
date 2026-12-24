// The first code of every batch process: it makes `process` look like the Node child the command line's code was
// written for (arguments, `send`, 'message', 'disconnect'), then runs that code, unchanged, from its bundle.

import { deserialize, serialize } from 'node:v8';

import { isBatchProgram, type BatchPort } from '../batch/protocol';
import { onTold, tell } from './control';
import { programArgs } from './programArgs';

/** How long a worker may take to close its models after its parent let go, before it is ended here. */
const CLOSE_LIMIT_MS = 10_000;

const child = process as unknown as { connected: boolean; send?: (message: unknown, callback?: (error: Error | null) => void) => boolean; disconnect?: () => void };

/** The end of a `child_process` channel, over a port: messages are Node's own serialization, so both ends see what they always saw. */
function connect(port: BatchPort): void {
  const gone = () => {
    if (!child.connected) return;
    child.connected = false;
    port.close();
    setTimeout(() => process.exit(), CLOSE_LIMIT_MS).unref();
    process.emit('disconnect');
  };
  child.connected = true;
  child.send = (message, callback) => {
    if (!child.connected) return false;
    port.postMessage(serialize(message));
    if (callback) setImmediate(callback, null);
    return true;
  };
  child.disconnect = gone;
  port.on('message', ({ data }) => {
    // Null is the parent's `disconnect()`.
    if (data === null) gone();
    else process.emit('message', deserialize(data as Uint8Array), undefined);
  });
  port.on('close', gone);
}

onTold((message, [port]) => {
  if (message.op !== 'start') return;
  const { program } = message;
  if (!isBatchProgram(program)) throw new Error('Not a batch program.');
  // No program finds its own path here, so none of them takes itself for the command that was typed.
  process.argv = [process.execPath, 'gimpshop-batch', ...programArgs(program, message.args)];
  child.connected = false;
  if (port) connect(port);
  void import(new URL(`./${program}.mjs`, import.meta.url).href).then(() => {
    // Only now: the program's own listeners are there.
    if (port) port.start();
    else tell({ op: 'finished', exitCode: Number(process.exitCode ?? 0) });
  }, (error: unknown) => {
    console.error(error);
    process.exit(1);
  });
});
