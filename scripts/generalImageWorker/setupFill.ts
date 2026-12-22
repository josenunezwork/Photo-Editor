/**
 * `npm run engine:setup-fill`: adds the local fill model (Big LaMa) to the engine's sandbox.
 *
 *   npm run engine:setup-fill                 build the sandbox image with the fill model, unless one is installed
 *   npm run engine:setup-fill -- --dry-run    say what it would download and run, then exit
 *   npm run engine:setup-fill -- --rebuild    build again although one is installed
 *
 * It says what it downloads and from where before it builds. Nothing else in the engine ever starts this: the engine
 * only picks an image that is already installed (ADR 0223). It builds under its own two tags and never touches the
 * default image, a running container or an image under another tag.
 */
import { execFile, spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { engineSettingsPath, readEngineSettings } from './engineSettings';
import { isEntryModule } from '../lib/isEntryModule';
import { FILL_MODEL_DOWNLOAD, GENERAL_IMAGE_TOOLKIT_REPOSITORY, localToolkitImages, newestLamaToolkitImage } from './toolkitImageChoice';

export const FILL_BASE_IMAGE = `${GENERAL_IMAGE_TOOLKIT_REPOSITORY}:toolkit`;
export const FILL_IMAGE = `${GENERAL_IMAGE_TOOLKIT_REPOSITORY}:toolkit-lama`;
const USAGE = 'Usage: npm run engine:setup-fill -- [--docker-socket <absolute path>] [--dry-run] [--rebuild]';

/** The two builds, in order: the sandbox image from this checkout, then the fill model on top of it. */
export function fillBuildCommands(socket: string, runtimeFolder: string): readonly (readonly string[])[] {
  const build = ['--host', `unix://${socket}`, 'build'];
  return [
    [...build, '--tag', FILL_BASE_IMAGE, runtimeFolder],
    [...build, '--file', join(runtimeFolder, 'Dockerfile.lama'), '--build-arg', `TOOLKIT_IMAGE=${FILL_BASE_IMAGE}`, '--tag', FILL_IMAGE, runtimeFolder],
  ];
}

export interface FillSetupPorts {
  readonly savedSocket: () => Promise<string | null>;
  /** Resolves with stdout, or rejects when the command fails. */
  readonly command: (file: string, args: readonly string[]) => Promise<string>;
  /** Runs a build with its output shown; resolves with the exit code. */
  readonly build: (args: readonly string[]) => Promise<number>;
  readonly print: (line: string) => void;
  readonly runtimeFolder: string;
}

/** Resolves with the exit code. */
export async function setupFill(args: readonly string[], ports: FillSetupPorts): Promise<number> {
  let socketGiven = null as string | null;
  for (let at = 0; at < args.length; at += 1) {
    if (args[at] === '--dry-run' || args[at] === '--rebuild') continue;
    const value = args[at + 1];
    if (args[at] !== '--docker-socket' || value === undefined || !isAbsolute(value)) { ports.print(USAGE); return 2; }
    socketGiven = value;
    at += 1;
  }
  const socket = socketGiven ?? await ports.savedSocket() ?? '/var/run/docker.sock';
  const answers = await ports.command('docker', ['--host', `unix://${socket}`, 'version', '--format', '{{.Server.Version}}']).then(() => true, () => false);
  if (!answers) {
    ports.print(`Nothing answers at ${socket}. Start the container runtime (for example: colima start --profile gimpshop-image-agent), or add --docker-socket with its socket path. Nothing was downloaded.`);
    return 1;
  }
  const installed = newestLamaToolkitImage(await localToolkitImages(socket, null, ports.command));
  if (installed && !args.includes('--rebuild')) {
    ports.print(`${installed.reference} already has the local fill model, so nothing was downloaded. To build it again, add --rebuild.`);
    return 0;
  }
  const commands = fillBuildCommands(socket, ports.runtimeFolder);
  ports.print(`This downloads the local fill model, ${FILL_MODEL_DOWNLOAD.size} from ${FILL_MODEL_DOWNLOAD.source}, and checks it against its pinned SHA-256.`);
  ports.print('The first time, it also downloads the sandbox’s Python image and packages, about 150 MB more. The finished image takes about 1.5 GB in the container runtime. No photo leaves this computer.');
  for (const command of commands) ports.print(`  docker ${command.map(value => /\s/.test(value) ? `'${value}'` : value).join(' ')}`);
  if (args.includes('--dry-run')) { ports.print('Dry run: nothing was downloaded or built.'); return 0; }
  for (const command of commands) {
    const code = await ports.build(command);
    if (code !== 0) { ports.print(`The build stopped with exit code ${String(code)}. The engine keeps using the image it had. Fix the error above, then run this again.`); return 1; }
  }
  const built = (await localToolkitImages(socket, FILL_IMAGE, ports.command)).find(image => image.reference === FILL_IMAGE);
  if (!built || newestLamaToolkitImage([built]) === null) { ports.print(`${FILL_IMAGE} was built but is not labelled as having the fill model, so the engine will not use it.`); return 1; }
  ports.print(`Built ${FILL_IMAGE}. Restart the engine to use it; npm run engine:doctor shows the image it picks.`);
  return 0;
}

async function main(): Promise<void> {
  const run = promisify(execFile);
  process.exitCode = await setupFill(process.argv.slice(2).filter(value => value !== '--'), {
    savedSocket: async () => (await readEngineSettings(engineSettingsPath(process.env)))['docker-socket'] ?? null,
    command: async (file, args) => (await run(file, [...args], { timeout: 20_000 })).stdout,
    build: args => new Promise(resolve => {
      const child = spawn('docker', [...args], { stdio: 'inherit' });
      child.on('error', () => { resolve(1); });
      child.on('exit', code => { resolve(code ?? 1); });
    }),
    print: line => { process.stdout.write(`${line}\n`); },
    runtimeFolder: fileURLToPath(new URL('../../runtime/general-image-worker', import.meta.url)),
  });
}

if (isEntryModule(import.meta.url)) await main();
