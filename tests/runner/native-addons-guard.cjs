/* global require, process */
/* eslint-disable @typescript-eslint/no-require-imports -- Node loads this CommonJS preloader before the worker environment exists. */
const Module = require('node:module');
const { isMainThread } = require('node:worker_threads');

if (!isMainThread) {
  const attempts = [];
  const nextTick = process.nextTick.bind(process);
  let fatalScheduled = false;
  const key = Symbol.for('gimpshop.runner.nativeAddonAudit');
  const reject = (filename) => {
    const path = String(filename);
    attempts.push(path);
    // A cleanup or environment teardown can occur after the final Vitest hook.
    // Capture the real queue before mocks so a caught late attempt still fails the worker.
    if (!fatalScheduled) {
      fatalScheduled = true;
      nextTick(() => {
        throw new Error(`Native addon attempt cannot be swallowed: ${attempts.join(', ')}`);
      });
    }
    throw new Error(`Native addon loading requires a process test: ${path}`);
  };
  // Record before Node or an optional dependency can swallow the load error.
  Module._extensions['.node'] = (_module, filename) => reject(filename);
  process.dlopen = (_module, filename) => reject(filename);
  Object.defineProperty(globalThis, key, {
    configurable: false,
    writable: false,
    value: Object.freeze({
      assertClean() {
        if (attempts.length) {
          throw new Error(`Native addon attempts require a process test: ${attempts.join(', ')}`);
        }
      },
    }),
  });
}
