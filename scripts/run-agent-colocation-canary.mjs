import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const port = '4296';
const outDir = 'dist-agent-colocation';
const nodeMajor = Number.parseInt(process.versions.node.split('.')[0] ?? '', 10);

if (nodeMajor !== 24) {
  throw new Error(`Agent colocation qualification requires Node 24; received ${process.versions.node}.`);
}

const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (/^(?:VITE|GIMPSHOP)_/u.test(key)) delete env[key];
}
env.VITE_AGENTIC_BUILD = 'true';
env.GIMPSHOP_BUILD_OUT_DIR = outDir;

const viteBin = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const playwrightBin = join(root, 'node_modules', '@playwright', 'test', 'cli.js');

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      env: options.env ?? env,
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (signal) reject(new Error(`${command} terminated by ${signal}.`));
      else resolve(code ?? 1);
    });
  });
}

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

await access(join(root, 'package.json'), constants.R_OK);
const buildCode = await run(process.execPath, [viteBin, 'build'], { env });
if (buildCode !== 0) process.exitCode = buildCode;
else {
  const preview = spawn(process.execPath, [viteBin, 'preview', '--outDir', outDir, '--host', '127.0.0.1', '--port', port, '--strictPort'], {
    cwd: root,
    env,
    stdio: 'inherit',
  });
  try {
    await waitForPreview();
    const testCode = await run(process.execPath, [playwrightBin, 'test', '--config=playwright.agent-colocation.config.ts'], { env });
    process.exitCode = testCode;
  } finally {
    preview.kill('SIGTERM');
  }
}
