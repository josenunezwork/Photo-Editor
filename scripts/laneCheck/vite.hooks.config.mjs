// The app's own build plus four read points for the checker. They exist only in the checker's build:
// nothing here is in the product, and any commit can be built this way without changing its files.
import { join } from 'node:path';
import { loadConfigFromFile, mergeConfig } from 'vite';

const source = process.env.LANE_CHECK_SOURCE ?? process.cwd();

/** file, the line to find (null: the end of the file), what to add after it. A moved line stops the build. */
const HOOKS = [
  ['src/state/editorStore.ts', null, '(globalThis.__laneCheck ??= {}).store = useEditorStore;'],
  ['src/lib/platform/recoveryCheckpointPort.ts', null, '(globalThis.__laneCheck ??= {}).autosave = flushRecoveryCheckpoint;'],
  ['src/ui/canvas/CanvasView.tsx', 'const compositor = new Compositor(canvas);', '((globalThis as any).__laneCheck ??= {}).renderer = compositor;'],
  ['src/ui/canvas/agent/creativePartnerCandidateAdapter.ts', 'c.spotlightDocument = previewDocument;', '((globalThis as any).__laneCheck ??= {}).draft = { document: previewDocument, crop: c.split?.crop, graph: c.draft.graph };'],
];

const hooks = {
  name: 'lane-check-hooks',
  enforce: 'pre',
  transform(code, id) {
    for (const [file, line, added] of HOOKS) {
      if (id.split('?')[0] !== join(source, file)) continue;
      if (line === null) return { code: `${code}\n${added.replace('(globalThis.', '((globalThis as any).')}\n`, map: null };
      if (code.split(line).length !== 2) this.error(`laneCheck: "${line}" is no longer once in ${file}; update scripts/laneCheck/vite.hooks.config.mjs.`);
      return { code: code.replace(line, `${line}\n${added}`), map: null };
    }
    return null;
  },
};

export default async (env) => {
  const own = await loadConfigFromFile(env, join(source, 'vite.config.ts'), source);
  return mergeConfig(own.config, { root: source, plugins: [hooks], build: { minify: false, sourcemap: false } });
};
