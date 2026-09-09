import { spawn } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveAgentColocationOutput } from './agent-colocation-output.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const port = '4296';
// Capture an explicit output location before sanitizing inherited build
// selectors. The default stays under the ignored temporary tree so a canary
// cannot dirty the checkout with a generated artifact directory.
const requestedOutDir = process.env.GIMPSHOP_BUILD_OUT_DIR?.trim();
const nodeMajor = Number.parseInt(process.versions.node.split('.')[0] ?? '', 10);

if (nodeMajor !== 24) {
  throw new Error(`Agent colocation qualification requires Node 24; received ${process.versions.node}.`);
}

const outDir = resolveAgentColocationOutput(root, requestedOutDir);

const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (/^(?:VITE|GIMPSHOP)_/u.test(key)) delete env[key];
}
env.NODE_ENV = 'production';
env.VITE_AGENTIC_BUILD = 'true';
env.GIMPSHOP_BUILD_OUT_DIR = outDir;

const tscBin = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
const viteBin = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const playwrightBin = join(root, 'node_modules', '@playwright', 'test', 'cli.js');
const children = new Set();
let interrupted = false;
let preview = null;

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      env: options.env ?? env,
      stdio: 'inherit',
    });
    children.add(child);
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      children.delete(child);
      if (signal) reject(new Error(`${command} terminated by ${signal}.`));
      else resolve(code ?? 1);
    });
  });
}

async function stop(child) {
  if (!child || child.exitCode !== null) return;
  await new Promise((resolve) => {
    const finish = () => resolve();
    child.once('exit', finish);
    if (!child.kill('SIGTERM')) finish();
  });
}

async function stopAll() {
  await Promise.all([...children].map((child) => stop(child)));
  await stop(preview);
}

const interrupt = () => {
  interrupted = true;
  void stopAll();
};

async function waitForPreview() {
  const url = `http://127.0.0.1:${port}/`;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // The preview child is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Preview did not become ready at ${url}.`);
}

process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);

let exitCode = 0;
try {
  console.log(`[agent-colocation] output directory: ${outDir}`);
  const packagePath = join(root, 'package.json');
  await access(packagePath, constants.R_OK);
  const packageJson = JSON.parse(await readFile(packagePath, 'utf8'));
  if (typeof packageJson.version === 'string') env.npm_package_version = packageJson.version;

  // Keep the build's two phases explicit while every child remains under the
  // exact Node 24 executable that launched this runner.
  const typecheckCode = await run(process.execPath, [tscBin, '-b'], { env });
  if (typecheckCode !== 0) exitCode = typecheckCode;
  else {
    const buildCode = await run(process.execPath, [viteBin, 'build'], { env });
    if (buildCode !== 0) exitCode = buildCode;
    else {
      preview = spawn(process.execPath, [viteBin, 'preview', '--outDir', outDir, '--host', '127.0.0.1', '--port', port, '--strictPort'], {
        cwd: root,
        env,
        stdio: 'inherit',
      });
      children.add(preview);
      preview.once('exit', () => children.delete(preview));
      await waitForPreview();
      exitCode = await run(process.execPath, [playwrightBin, 'test', '--config=playwright.agent-colocation.config.ts'], { env });
    }
  }
} catch (error) {
  if (!interrupted) console.error(error);
  exitCode = interrupted ? 130 : 1;
} finally {
  await stopAll();
  process.removeListener('SIGINT', interrupt);
  process.removeListener('SIGTERM', interrupt);
}
process.exitCode = exitCode;
