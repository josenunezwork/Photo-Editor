import { afterAll, afterEach } from 'vitest';

const audit = Reflect.get(globalThis, Symbol.for('gimpshop.runner.nativeAddonAudit')) as
  | Readonly<{ assertClean: () => void }>
  | undefined;
if (!audit) throw new Error('The isolated-thread native addon guard was not preloaded.');
// Environment imports precede setup: this detects optional addon attempts caught by jsdom.
audit.assertClean();
afterEach(() => audit.assertClean());
afterAll(() => audit.assertClean());
