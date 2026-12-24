// Builds the code a photo check runs, from one commit or from the working tree, into three bundles: product
// preparation, Ask's background outline, and Ask's fill shader for the browser.
import { build } from 'esbuild';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { hash } from './photoMeasure.mjs';

export const REPO = path.resolve(import.meta.dirname, '../..');
export const WORK = path.join(REPO, '.tmp/laneCheck');
export const git = (...args) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8' }).trim();

/** The source folder for a ref: the working tree for '.', otherwise an exported copy of that commit. */
async function treeFor(ref) {
  if (ref === '.') return { root: REPO, label: `working tree on ${git('rev-parse', '--short=10', 'HEAD')}` };
  const commit = git('rev-parse', '--short=10', `${ref}^{commit}`), root = path.join(WORK, 'trees', commit);
  if (!fs.existsSync(root)) {
    const part = `${root}.${process.pid}`;
    fs.mkdirSync(part, { recursive: true });
    const tar = spawn('tar', ['-x', '-C', part], { stdio: ['pipe', 'inherit', 'inherit'] });
    const archive = spawn('git', ['archive', commit, 'src', 'scripts', 'package.json', 'tsconfig.json'], { cwd: REPO, stdio: ['ignore', 'pipe', 'inherit'] });
    archive.stdout.pipe(tar.stdin);
    await Promise.all([tar, archive].map(child => new Promise((done, fail) => child.on('close', code => code ? fail(new Error(`Could not export ${commit}.`)) : done()))));
    fs.renameSync(part, root);
  }
  return { root, label: commit };
}

const ENTRY = {
  product: `
export { decodePngPixels } from '@/lib/image/pngDecoder';
export { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
export { BRAND_MARK_LEARN_MAX_EDGE, buildLocalMethodMarkEvidence, createBrandMarkLearner } from '@/lib/automation/generalImage/methodBrandMarks';
export { buildLook } from '@/lib/automation/generalImage/methodLocalMarginTextTestFixtures';
export { runLocalMethod, finishLocalMethodReview } from '@/lib/automation/generalImage/methodLocalRunner';
export { resolveMethodSubject } from '@/lib/automation/generalImage/methodLocalSam';
export { prepareProjectMethodNativePixels } from '@/lib/automation/project/jobs/projectMethodNativePixels';
export { openLocalObjectModel } from '@/../scripts/marketplaceBatch/localObjectModel';`,
  ask: `
export { createSubjectBackgroundPreparation } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
export { computeSubjectCutout } from '@/ui/projects/marketplace-batch-lazy/subjectCutoutLocal';`,
  shader: `
import { FboPool } from '@/engine/gl/fboPool';
import { FullscreenQuad } from '@/engine/gl/quad';
import { Texture } from '@/engine/gl/texture';
import { OpExecutor } from '@/engine/ops/executor';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { compileCreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/ownedGraphCompiler';
import { issueSubjectBackgroundCapabilityV1 } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundCapability';
/** The fill node Ask's own compiler writes, so a setting added there reaches the shader here. "found" is what the outline found besides its mask. */
function fillNode([r, g, b]: number[], found: any) {
  const digest = 'a'.repeat(64), size = { width: 9, height: 5 };
  const document = createDocument({ id: 'photo', name: 'p', ...size, layers: [createRasterLayer({ id: 'base', name: 'b', ...size })], activeLayerId: 'base' });
  const region: any = { regionId: 'area', acceptanceId: 'a', referenceBranchId: 'r', referenceFrameId: 'f', ...size, mapping: 'identity-v1', maskGeneration: 1,
    maskDigest: 'a8:9x5:45:0:0', provenance: 'local-match', polarity: 'edit-inside', source: { documentId: 'photo', revision: 1, replacementEpoch: 1, historyEpoch: 1,
      resourceGeneration: 1, rendererGeneration: 1, ...size, sourceDigest: digest, sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0' } };
  const capability = issueSubjectBackgroundCapabilityV1({ sessionId: 's', assignmentId: 'a', intentRevision: 1, workEpoch: 1, attemptId: 't', source: region.source, parentBranchId: null, origin: 'local' }, [region], () => found.floorShadow ?? null)!;
  const graph: any = { version: 'creative-assignment-graph-v1', sourceDigest: digest, regions: [region], protection: null, operations: [{ instanceId: 'fill',
    scope: { kind: 'region', regionId: 'area' }, kind: 'color-fill', opacityPermille: 1000, redByte: r, greenByte: g, blueByte: b, transparentPermille: 0 }] };
  const ownedIds: any = { strategy: 'masked-adjustment-v1', protectionLayerId: null, baseLayerId: 'base', adjustmentLayerId: null, globalEffects: [],
    regionAdjustments: [{ regionId: 'area', layerId: 'bg', effects: [{ instanceId: 'fill', effectId: 'e' }] }] };
  const made: any = compileCreativeAssignmentGraphV1({ sourceDocument: document, anchorDocument: document, graph, ownedIds, regions: [region], attemptOrigin: 'local', subjectBackgroundCapability: capability } as any);
  if (made.code !== 'compiled') throw new Error('Ask refused the colour fill: ' + made.reason);
  const node = made.document.layers[1].effects[0];
  for (const part of Object.values(found)) for (const [name, value] of Object.entries(part ?? {})) if (JSON.stringify(node.params[name]) !== JSON.stringify(value)) throw new Error('The outline found ' + name + ', and the compiled fill does not carry it');
  return node;
}
const LIN = Float32Array.from({ length: 256 }, (_, c) => { c /= 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
const SRGB = Uint8Array.from({ length: 4097 }, (_, i) => { const v = i / 4096; return Math.round(255 * (v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055)); });
const bytes = (text: string) => (Uint8Array as any).fromBase64(text) as Uint8Array;
let engine: any = null;
const flip = (from: any, w: number, h: number, step: number) => { const to = new from.constructor(from.length), row = w * step; for (let y = 0; y < h; y++) to.set(from.subarray(y * row, (y + 1) * row), (h - 1 - y) * row); return to; };
/**
 * Draws one fill the way the compositor does: the op on the linear photo, then mixed by the mask. Opaque photos only.
 * Textures hold the bottom row first, as in the app, because a fill can look up its place in the document. Also answers
 * which settings the fill had and which uniforms its programs read, for the checker to refuse what it does not know.
 */
export function draw(w: number, h: number, photo64: string, mask64: string, colour: number[], found: any): { out: string; settings: string[]; uniforms: string[] } {
  if (!engine) {
    const gl = document.createElement('canvas').getContext('webgl2', { premultipliedAlpha: false })!;
    if (!gl?.getExtension('EXT_color_buffer_float')) throw new Error('WebGL2 with float targets is unavailable');
    const formats: any = { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT }, pool = new FboPool(gl, formats), quad = new FullscreenQuad(gl);
    engine = { gl, formats, ops: new OpExecutor(gl, formats, pool, quad) };
  }
  const { gl, formats, ops } = engine, photo = bytes(photo64), mask = bytes(mask64), linear = new Float32Array(w * h * 4);
  for (let i = 0; i < linear.length; i += 4) { for (let c = 0; c < 3; c++) linear[i + c] = LIN[photo[i + c]!]!; linear[i + 3] = 1; }
  const source = new Texture(gl, { width: w, height: h, ...formats }), cover = new Texture(gl, { width: w, height: h, internalFormat: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE, filter: gl.NEAREST } as any);
  source.uploadPixels(flip(linear, w, h, 4), gl.RGBA, gl.FLOAT);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); cover.uploadPixels(flip(mask, w, h, 1)); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  const node = fillNode(colour, found), used = new Set<WebGLProgram>(), uniforms = new Set<string>(), use = gl.useProgram;
  gl.useProgram = (program: WebGLProgram) => { if (program) used.add(program); use.call(gl, program); };
  // A commit from before adjustments had areas takes the live selection's clip ahead of the mask.
  const mix = 'keepAdjustmentAreas' in ops ? [cover] : [null, cover];
  let result: any; try { result = ops.applyEffects(source, [node], w, h, ...mix); } finally { delete gl.useProgram; }
  for (const program of used) for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) uniforms.add(gl.getActiveUniform(program, i).name.replace(/\\[0\\]$/, ''));
  let filled: any = new Float32Array(w * h * 4);
  result.framebuffer.bind(); gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, filled); filled = flip(filled, w, h, 4);
  ops.release(result); source.destroy?.(); cover.destroy?.();
  if (gl.getError()) throw new Error('WebGL reported an error');
  const out = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) { const m = mask[i]! / 255; for (let c = 0; c < 3; c++) {
    const v = m === 0 ? linear[i * 4 + c]! : m === 1 ? filled[i * 4 + c]! : linear[i * 4 + c]! * (1 - m) + filled[i * 4 + c]! * m;
    out[i * 3 + c] = SRGB[Math.round(Math.max(0, Math.min(1, v)) * 4096)]!; } }
  return { out: (out as any).toBase64(), settings: Object.keys(node.params), uniforms: [...uniforms] };
}`,
};

/** Product tests' look builder imports vitest, the outline imports a browser worker, and Keep hands refinement to another worker. */
const plugin = root => ({ name: 'photo-check', setup(b) {
  b.onResolve({ filter: /^@\// }, a => b.resolve(`./src/${a.path.slice(2)}`, { resolveDir: root, kind: a.kind }));
  b.onResolve({ filter: /^vitest$/ }, () => ({ path: 'vitest', namespace: 'stub' }));
  b.onResolve({ filter: /\/localSegmentationRuntime$/ }, () => ({ path: 'segmentation', namespace: 'stub' }));
  b.onLoad({ filter: /.*/, namespace: 'stub' }, a => ({ contents: a.path === 'vitest'
    ? 'const f = new Proxy(function () {}, { get: () => f, apply: () => f }); export { f as expect, f as it, f as describe, f as vi };'
    : 'export class LocalSegmentationRuntime { constructor() { throw new Error("No people model in a photo check."); } }' }));
  b.onLoad({ filter: /\/subjectCutoutFull\.ts$/ }, a => ({ loader: 'ts', resolveDir: path.dirname(a.path), contents: `import { refineSubjectCutout } from './subjectCutoutRefinement';
    export const refineFullSubjectCutout = async (width: any, height: any, rgba: any, seed: any, grid: any) => refineSubjectCutout({ width, height, rgba }, seed, grid);` }));
} });

/** Bundles both parts of a ref. `key` names what the part's code is, so two commits with the same code share results. */
export async function buildSide(ref) {
  const { root, label } = await treeFor(ref), text = {};
  for (const [name, contents] of Object.entries(ENTRY)) {
    const browser = name === 'shader';
    const made = await build({ stdin: { contents, resolveDir: root, loader: 'ts', sourcefile: `${name}.ts` }, bundle: true, write: false, absWorkingDir: root, tsconfig: path.join(root, 'tsconfig.json'),
      outfile: `${name}.js`, logLevel: 'error', minifyWhitespace: true, legalComments: 'none', plugins: [plugin(root)], target: 'es2024', loader: { '.wasm': 'binary' },
      define: { 'import.meta.env': '{"DEV":false,"PROD":true,"MODE":"test"}', ...(browser ? {} : { 'import.meta.url': '__photoCheckUrl' }) },
      ...(browser ? { format: 'iife', globalName: '__shader', platform: 'browser' } : { format: 'esm', platform: 'node', external: ['onnxruntime-node', 'vite'],
        banner: { js: "import{createRequire as __cr}from'node:module';const __photoCheckUrl=globalThis.__photoCheckUrl;const require=__cr(__photoCheckUrl);" } }) });
    text[name] = made.outputFiles[0].text.replace(/"(?:\.\.\/)+node_modules\//g, '"node_modules/'); // a label only; it would give the same code two names
  }
  const key = { product: hash(text.product), ask: hash(text.ask, text.shader) }, file = {};
  fs.mkdirSync(path.join(WORK, 'bundles'), { recursive: true });
  for (const name of Object.keys(ENTRY)) { file[name] = path.join(WORK, 'bundles', `${name}-${hash(text[name])}.mjs`); fs.writeFileSync(file[name], text[name]); }
  return { root, label, key, file };
}
