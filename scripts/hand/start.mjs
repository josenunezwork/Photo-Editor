// @ts-check
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { builtFile } from './builtFile.mjs';

const ENTRY = 'scripts/hand/cli.ts';
const file = await builtFile(ENTRY).catch(() => null);
if (file) await import(pathToFileURL(file).href);
else process.exitCode = spawnSync('npx', ['vite-node', ENTRY, ...process.argv.slice(2)], { stdio: 'inherit', cwd: `${import.meta.dirname}/../..` }).status ?? 1;
