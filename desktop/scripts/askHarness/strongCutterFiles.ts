/** Where the two files of the app's stronger cut-out model lie, and whether they are here. The command line asks before it loads any tool, so nothing heavy is loaded for it. */
import { statSync } from 'node:fs';
import { join } from 'node:path';

import { STRONG_MODEL_FILE, STRONG_RUNTIME_FILE, type PinnedFile } from '@/lib/segmentation/strongCutterModel';

import { localModelCacheDirectory } from '../../../scripts/marketplaceBatch/liteRtNode';
import type { FileAt } from './graphicsAsked';

const pinned = (name: string, { byteLength, sha256 }: PinnedFile, ending: string): FileAt => ({ path: join(localModelCacheDirectory(), `${name}-${sha256.slice(0, 12)}.${ending}`), byteLength, sha256 });
export const strongCutterAt = (): readonly [runtime: FileAt, model: FileAt] => [pinned('onnx-runtime-jspi', STRONG_RUNTIME_FILE, 'wasm'), pinned('birefnet-v2-lite', STRONG_MODEL_FILE, 'onnx')];
/** Asked before each call: they may be brought in the middle of a wish. */
export const isStrongCutterHere = (): boolean => strongCutterAt().every(({ byteLength, path }) => { try { return statSync(path).size === byteLength; } catch { return false; } });
/** For whoever has the smaller one alone. It is the cure for no single doubt, so it is said once and apart from them; empty where both are here, and in the Mac app, whose desk opens no page for the graphics chip, so that no command helps (buildDeskHost.mjs answers for this file). */
export const onlySmallerCutter = (): string => (isStrongCutterHere() ? '' : `This Mac has only the smaller of the app’s two cut-out models. The stronger one gets more things right, above all fur, hair and thin parts: \`npm run desk:models\` brings it (${Math.round(strongCutterAt().reduce((sum, { byteLength }) => sum + byteLength, 0) / 1_000_000).toString()} MB, once) and asks first.`);
