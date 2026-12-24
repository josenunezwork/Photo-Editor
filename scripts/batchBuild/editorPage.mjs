// @ts-check
import { join } from 'node:path';

export const EDITOR_PAGE_MODULE = 'scripts/catalogue/editorRuntime.ts';

/** How Vite reads Prepare's page, served from source (editorSession.ts) or built (build.mjs). @param {string} root */
export const editorPageSettings = root => ({ configFile: /** @type {const} */ (false), root, resolve: { alias: { '@': join(root, 'src') } } });
