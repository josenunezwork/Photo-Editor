// `@playwright/test` for the command line's code in the app: `chromium.launch` and the few page calls that code makes,
// on a hidden window of the app itself (batch/pages.ts), so no second browser is shipped or started.

import { call } from './control';

/** An argument as source text. Playwright carries undefined, NaN, the infinities and -0; JSON does not. Anything else is refused, never changed. */
export function asSource(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (typeof value === 'number') return Object.is(value, -0) ? '-0' : String(value);
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(asSource).join(',')}]`;
  if (typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value) as null)) {
    return `({${Object.entries(value).map(([key, entry]) => `[${JSON.stringify(key)}]:${asSource(entry)}`).join(',')}})`;
  }
  throw new Error('This value cannot be given to a page of the app.');
}

let last = 0;

async function openPage(proxy: { readonly server: string; readonly bypass?: string }) {
  const id = ++last;
  await call(at => ({ op: 'page-open', id, call: at, proxy: { server: proxy.server, bypass: proxy.bypass ?? '' } }));
  return {
    goto: (url: string) => call(at => ({ op: 'page-goto', id, call: at, url })),
    evaluate: (run: (argument: never) => unknown, argument?: unknown) =>
      call(at => ({ op: 'page-run', id, call: at, script: `(${String(run)})(${asSource(argument)})` })),
    close: () => call(at => ({ op: 'page-close', id, call: at })),
  };
}

export const chromium = {
  executablePath: () => process.execPath,
  launch(options: { readonly proxy?: { readonly server: string; readonly bypass?: string } } = {}) {
    // Both callers keep their page on one address of this Mac. A page without that limit is not theirs.
    const { proxy } = options;
    if (!proxy) return Promise.reject(new Error('A page of the app needs a proxy that keeps it on this Mac.'));
    const pages: { close(): Promise<unknown> }[] = [];
    const newPage = async () => {
      const page = await openPage(proxy);
      pages.push(page);
      return page;
    };
    return Promise.resolve({
      newPage,
      newContext: () => Promise.resolve({ newPage }),
      close: async () => { await Promise.all(pages.splice(0).map(page => page.close())); },
    });
  },
};
