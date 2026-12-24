import { createHash } from 'node:crypto';
import { readFile, lstat, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isCommittedSource, readCommittedEditorSource } from './editorSource.mjs';
import { checkDispatch, command, rendererPackage, script } from './package.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = reason => { throw new Error(`working-set-entry-refused: ${reason}`); };
const configKeys = new Set(['global_prefix', 'noproxy', 'local_prefix', 'globalconfig', 'userconfig', 'init_module',
  'npm_version', 'node_gyp', 'cache', 'user_agent', 'prefix', 'loglevel']);
const npmKeys = new Set(['npm_execpath', 'npm_node_execpath', 'npm_command', 'npm_lifecycle_event', 'npm_lifecycle_script',
  'npm_package_json', 'npm_package_name', 'npm_package_version', 'npm_package_engines_node',
  ...[...configKeys].map(key => 'npm_config_' + key)]);

/** Validate dispatch before loading Vite; no injected runtime or npm lifecycle route inherits qualification. */
export async function entryEnvironment(root, env = process.env, execArgv = process.execArgv) {
  if (execArgv.length || Object.keys(env).some(key => /^(NODE_OPTIONS|NODE_PATH|DYLD_|LD_)/u.test(key))) fail('injected runtime options');
  if (Object.keys(env).some(key => /^(VITE_|GIMPSHOP_|FEATURE_WORKING_SET_)/u.test(key))) fail('editor or worker environment override');
  if (env.NODE_ENV !== undefined && env.NODE_ENV !== 'development') fail('NODE_ENV must be absent or development');
  if (await realpath(root) !== root) fail('linked checkout');
  const runtime = JSON.parse(await readFile(join(root, 'scripts/featureProjects/workingSet/entry-runtime.json'), 'utf8'));
  if (process.version !== runtime.node) fail(`qualified local command requires Node ${runtime.node}`);
  const path = join(root, 'package.json'), stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 4 * 1024 ** 2) fail('package file shape');
  const absent = async path => {
    try { await lstat(path); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
    fail('unqualified resolution or dotenv override');
  };
  // vite-node loads the ordinary config and dotenv before cli.ts can run its source fences.
  for (const name of ['.env', '.env.local', '.env.development', '.env.development.local']) await absent(join(root, name));
  for (const scope of ['scripts', 'scripts/featureProjects', 'scripts/featureProjects/workingSet']) {
    const directory = join(root, scope);
    if (await realpath(directory) !== directory) fail('linked executable scope');
    await absent(join(directory, 'package.json')); await absent(join(directory, 'node_modules'));
  }
  const bytes = await readFile(path), projected = rendererPackage(bytes);
  checkDispatch(bytes);
  const source = readCommittedEditorSource(root);
  const committedPackage = source.files.find(f => f.path === 'package.json');
  for (const name of ['vite.config.ts', 'tsconfig.json', 'postcss.config.js', 'tailwind.config.js', 'package-lock.json']) {
    const file = source.files.find(f => f.path === name), bytes = await readFile(join(root, name));
    if (!file || !isCommittedSource(file, bytes)) fail(`qualified configuration mismatch: ${name}`);
  }
  if (!committedPackage || !isCommittedSource(committedPackage, projected)) fail('qualified package metadata mismatch');
  const metadata = JSON.parse(projected.toString('utf8'));
  const npm = Object.keys(env).some(key => key.startsWith('npm_'));
  if (npm) {
    if (Object.keys(env).some(key => key.toLowerCase().startsWith('npm_') && !npmKeys.has(key))) fail('unsupported npm lifecycle settings');
    if (env.npm_lifecycle_event !== script || env.npm_lifecycle_script !== command || env.npm_package_json !== path
      || !['run', 'run-script'].includes(env.npm_command) || env.npm_package_name !== metadata.name
      || env.npm_package_version !== metadata.version || env.npm_package_engines_node !== metadata.engines.node
      || env.npm_config_npm_version !== runtime.npm || env.npm_config_user_agent !== `npm/${runtime.npm} node/${process.version} darwin arm64 workspaces/false`
      || !env.npm_node_execpath || await realpath(env.npm_node_execpath) !== await realpath(process.execPath)
      || !env.npm_execpath || JSON.parse(await readFile(join(dirname(env.npm_execpath), '../package.json'), 'utf8')).version !== runtime.npm) {
      fail('unsupported npm dispatch; use npm run studio:working-files -- or a direct supervised node command');
    }
  } else if (Object.keys(env).some(key => key.toLowerCase().startsWith('npm_'))) fail('unsupported npm environment');
  const loader = join(root, 'node_modules/vite-node/vite-node.mjs');
  if (await realpath(loader) !== loader || hash(await readFile(loader)) !== runtime.viteNodeSha256) fail('qualified vite-node loader mismatch');
  const identity = { route: npm ? 'npm' : 'direct-supervised', script, command, pre: null, post: null,
    npmVersion: npm ? runtime.npm : null, packageVersion: metadata.version, nodeEnv: 'development', packageMetadataSha256: hash(projected) };
  // The renderer consumes the checked version in either supervised route, never ambient scripts or npm settings.
  const childEnv = { HOME: env.HOME, ...(env.TMPDIR ? { TMPDIR: env.TMPDIR } : {}),
    PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', TZ: 'UTC',
    NODE_ENV: 'development', npm_package_version: metadata.version,
    FEATURE_WORKING_SET_WORKER: '1', FEATURE_WORKING_SET_ENTRY: JSON.stringify(identity) };
  return { loader, env: childEnv };
}
