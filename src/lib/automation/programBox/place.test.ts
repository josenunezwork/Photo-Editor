// This folder is the one place of `src/` that the Mac app's own code may read besides the bridge contract
// (platformSeam.contract.test.ts). It is bundled into a worker without a page and into the main process, so nothing it
// reaches may know a window, a page, the store, the app's screens or the platform. Followed here by the parser, through every import that runs.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';

import { AST_NODE_TYPES } from '@typescript-eslint/types';
import { parseForESLint } from '@typescript-eslint/parser';
import { expect, it, onTestFinished } from 'vitest';

import { CAPABILITY_IFRAME_BRIDGE_SHA256, CAPABILITY_IFRAME_SRCDOC } from '@/lib/automation/generalImage/capability/capabilityBrowserSandbox';
import { decodeCapabilityBinaryReplyFrame, encodeCapabilityBinaryReplyFrame, isCapabilityReadyBinaryFrame } from '@/lib/automation/generalImage/capability/capabilityProtocol';
import { resampleRgbaCatmullRom } from '@/lib/automation/generalImage/detailTransfer';
import { setFiltersWasmEnabled } from '@/lib/pixelOps/filtersWasm';

import { BOX_FRAME, isFrameReady, readFrameReply } from './frame';
import { resample } from './kit/resample';

const PLACE = 'src/lib/automation/programBox';
/** They read and write Photoshop files, JPEGs and PNGs: bytes in, bytes out. */
const PACKAGES = ['ag-psd', 'ag-psd/dist/engineData', 'fflate', 'jpeg-js'];
/** All that this code may use without importing it: the language, and a few pure things every worker and Node have. */
const FREE = new Set([...Object.getOwnPropertyNames(globalThis).filter(name => /^(?:[A-Z]\w*Error|(?:Big)?(?:Ui|I)nt\d+(?:Clamped)?Array|Float\d+Array|Object|Array|ArrayBuffer|SharedArrayBuffer|DataView|Map|Set|WeakMap|WeakSet|Promise|Proxy|Reflect|Symbol|String|Number|Boolean|BigInt|Math|JSON|Date|RegExp|Error|Intl|Infinity|NaN|undefined|isFinite|isNaN|parseInt|parseFloat)$/u.test(name)), 'TextEncoder', 'TextDecoder']);

interface Found { readonly file: string; readonly what: string }
type Read = (path: string) => string | null;
const fromDisk: Read = path => (existsSync(path) && /\.tsx?$/u.test(path) ? readFileSync(path, 'utf8') : null);

/** Everything impure that `roots` reach. An empty list is a pure place. */
function impureIn(roots: readonly string[], read: Read = fromDisk): Found[] {
  const found: Found[] = [], seen = new Set<string>(), todo = [...roots];
  for (let file = todo.pop(); file !== undefined; file = todo.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    if (/^src\/(?:ui|state|driver|theme)\/|^src\/lib\/platform\/|\.tsx$/u.test(file)) { found.push({ file, what: 'is a screen, the store or the platform' }); continue; }
    const { ast, scopeManager } = parseForESLint(read(file)!, { sourceType: 'module', range: true, loc: true });
    for (const { identifier, isTypeReference } of scopeManager.globalScope!.through) if (!isTypeReference && !FREE.has(identifier.name)) found.push({ file, what: `uses ${identifier.name}` });
    const follow = (specifier: string): void => {
      if (!/^(?:@\/|\.)/u.test(specifier)) { if (!PACKAGES.includes(specifier)) found.push({ file, what: `imports ${specifier}` }); return; }
      const path = specifier.startsWith('@/') ? `src/${specifier.slice(2)}` : posix.join(posix.dirname(file), specifier), target = [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`].find(one => read(one) !== null);
      if (target) todo.push(target); else found.push({ file, what: `imports ${specifier}, which cannot be followed` });
    };
    for (const node of ast.body) {
      if (node.type === AST_NODE_TYPES.ImportDeclaration && node.importKind !== 'type' && !(node.specifiers.length > 0 && node.specifiers.every(one => one.type === AST_NODE_TYPES.ImportSpecifier && one.importKind === 'type'))) follow(node.source.value);
      if ((node.type === AST_NODE_TYPES.ExportAllDeclaration || node.type === AST_NODE_TYPES.ExportNamedDeclaration) && node.source && node.exportKind !== 'type') follow(node.source.value);
    }
    if (/\bimport\s*\(|\bimport\.meta\b|\brequire\s*\(/u.test(read(file)!.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gmu, ''))) found.push({ file, what: 'loads something while it runs' });
  }
  return found;
}

const inPlace = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? inPlace(`${folder}/${entry.name}`) : /(?<!\.test)\.ts$/u.test(entry.name) ? [`${folder}/${entry.name}`] : []));

it('reaches no window, page, store, screen, platform or package but those for Photoshop files, JPEGs and PNGs', () => {
  const roots = inPlace(PLACE);
  expect(roots.length).toBeGreaterThan(15);
  expect(impureIn(roots)).toEqual([]);
});

it.each([
  ['a window', { 'src/a.ts': 'export const wide = window.innerWidth;' }, 'uses window'],
  ['a page behind a name of its own', { 'src/a.ts': 'export const make = () => { const page = document; return page; };' }, 'uses document'],
  ['the global object', { 'src/a.ts': "export const ask = globalThis['fet' + 'ch'];" }, 'uses globalThis'],
  ['the network', { 'src/a.ts': "export const ask = () => fetch('/a');" }, 'uses fetch'],
  ['the store, two files away', { 'src/a.ts': "import { b } from './b';\nexport const a = b;", 'src/b.ts': "import { useEditorStore } from '@/state/editorStore';\nexport const b = useEditorStore;", 'src/state/editorStore.ts': '' }, 'is a screen, the store or the platform'],
  ['the store by a re-export', { 'src/a.ts': "export * from '@/state/editorStore';", 'src/state/editorStore.ts': '' }, 'is a screen, the store or the platform'],
  ['a package', { 'src/a.ts': "import { app } from 'electron';\nexport const a = app;" }, 'imports electron'],
  ['a late import', { 'src/a.ts': "export const late = () => import('@/state/editorStore');" }, 'loads something while it runs'],
])('finds %s', (_name, files, what) => {
  expect(impureIn(['src/a.ts'], path => (files as Readonly<Record<string, string>>)[path] ?? null).map(one => one.what)).toEqual([what]);
});

it('lets a type be read from anywhere, and a local name be called window', () => {
  expect(impureIn(['src/a.ts'], path => (path === 'src/a.ts' ? "import type { Store } from '@/state/editorStore';\nimport { type Host } from '@/lib/platform/host/platformHost';\nexport const wide = (window: Store, host: Host) => [window, host];" : null))).toEqual([]);
});

it('mounts the very frame of the mask and measurement box, which only allows a text to become a function besides', () => {
  expect(BOX_FRAME).toBe(CAPABILITY_IFRAME_SRCDOC.replace(`script-src ${CAPABILITY_IFRAME_BRIDGE_SHA256}`, `script-src ${CAPABILITY_IFRAME_BRIDGE_SHA256} 'unsafe-eval'`));
  const bytes = (...values: number[]): ArrayBuffer => new Uint8Array(values).buffer, most = 64, whole = encodeCapabilityBinaryReplyFrame({ id: 3, ok: true }, bytes(1, 2, 3)), changed = (at: number, value: number): ArrayBuffer => { const copy = whole.slice(0); new Uint8Array(copy)[at] = value; return copy; };
  for (const data of [bytes(0x43, 0x41, 0x50, 0x52), bytes(0x43, 0x41, 0x50), bytes(0x43, 0x41, 0x50, 0x53), new Uint8Array([0x43, 0x41, 0x50, 0x52]), null]) expect(isFrameReady(data)).toBe(isCapabilityReadyBinaryFrame(data));
  for (const data of [whole, encodeCapabilityBinaryReplyFrame({ id: 1 }), bytes(1, 2), changed(3, 200), changed(7, 9), changed(8, 0), whole.slice(0, -1), encodeCapabilityBinaryReplyFrame({ id: 1 }, new ArrayBuffer(65)), new ArrayBuffer(9000), 'text', null]) {
    const theirs = decodeCapabilityBinaryReplyFrame(data, most);
    expect(readFrameReply(data, most)).toEqual(theirs.ok ? { header: theirs.header, payload: theirs.payload } : null);
  }
});

it('makes pictures larger and smaller exactly as the engine does in its plain way; the box has no fast one', () => {
  setFiltersWasmEnabled(false);
  onTestFinished(() => { setFiltersWasmEnabled(true); });
  const data = Uint8Array.from({ length: 23 * 17 * 4 }, (_, at) => (at * 7919 + Math.floor(at / 4) * 31) % 256), source = { width: 23, height: 17, data };
  for (const [width, height] of [[23, 17], [46, 34], [12, 9], [40, 9], [1, 1], [31, 50]] as const) expect(resample(source, width, height)).toEqual(resampleRgbaCatmullRom(source, width, height));
});
