import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const output = process.env.CP19_FINAL_ARTIFACTS ?? '/private/tmp/cp19-final-artifacts-output';
const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(VITE_|GIMPSHOP_|OPENAI_API_KEY$|GEMINI_API_KEY$|GOOGLE_API_KEY$)/.test(name)));
// The fourth artifact is the Agent-disabled configuration: standalone in every
// other respect, so the only difference an assertion can attribute is the flag.
const modes = {
  standalone: {},
  hosted: { VITE_HOSTED_ACCESS_ENABLED: 'true', VITE_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'sb_publishable_cp19nonproduction000000000000', VITE_TURNSTILE_SITE_KEY: '0x4AAAAAAACp19LocalBrowserOnly',
    VITE_SUPPORT_EMAIL: 'support@gimpshop.app', VITE_PRIVACY_URL: 'https://gimpshop.app/privacy', VITE_TERMS_URL: 'https://gimpshop.app/terms' },
  agentic: { VITE_AGENTIC_BUILD: 'true' },
  agentDisabled: { GIMPSHOP_AGENT_RUNS: '0' },
};
/**
 * Read a rule out of the build's own inspector rather than copying it here. A
 * transcribed regex would silently stop being the shipped rule the first time
 * `scripts/inspect-client-privacy-dist.ts` tightens it; this fails loudly instead.
 */
const inspector = readFileSync(resolve(root, 'scripts/inspect-client-privacy-dist.ts'), 'utf8');
const buildRule = name => {
  const line = inspector.split('\n').find(value => value.startsWith(`const ${name} = /`));
  if (!line) throw new Error(`inspect-client-privacy-dist.ts no longer declares ${name}`);
  const body = line.slice(line.indexOf('/') + 1, line.lastIndexOf('/'));
  return new RegExp(body, /\/([a-z]*);\s*$/.exec(line)?.[1] ?? '');
};
const KEY_SHAPED_LITERAL = buildRule('KEY_SHAPED_LITERAL');
const PROVIDER_BROWSER_TRANSPORT = buildRule('PROVIDER_BROWSER_TRANSPORT');
const files = directory => readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(resolve(directory, entry.name)) : [resolve(directory, entry.name)]);
const emitted = artifact => files(artifact).filter(file => /\.(?:html|[cm]?js|map)$/i.test(file) || file.endsWith('/_headers'));
mkdirSync(output, { recursive: true });
const report = { sha, node: process.version, keyShapeRule: KEY_SHAPED_LITERAL.source, modes: {} };
for (const [mode, flags] of Object.entries(modes)) {
  const artifact = resolve(output, mode);
  const env = { ...environment, ...flags, GIMPSHOP_BUILD_OUT_DIR: artifact, GIMPSHOP_PRIVACY_DIST: artifact };
  const buildLog = execFileSync('npm', ['run', 'build'], { cwd: root, env, encoding: 'utf8' });
  writeFileSync(resolve(output, `${mode}-build.log`), buildLog);
  let privacy;
  try { privacy = { status: 'passed', output: execFileSync('npx', ['vite-node', '--script', 'scripts/inspect-client-privacy-dist.ts'], { cwd: root, env, encoding: 'utf8' }) }; }
  catch (error) { privacy = { status: 'failed', output: String(error.stdout ?? '') + String(error.stderr ?? '') }; }
  const index = readFileSync(resolve(artifact, 'index.html'), 'utf8');
  const precache = mode === 'hosted' ? [] : JSON.parse(readFileSync(resolve(artifact, 'precache-manifest.json'), 'utf8'));
  const maintenanceMaps = files(artifact).filter(file => file.endsWith('.js.map') && JSON.parse(readFileSync(file, 'utf8')).sources.some(source => source.includes('lib/library/libraryMaintenance.ts')));
  const maintenance = maintenanceMaps.map(file => {
    const path = relative(artifact, file.slice(0, -4));
    return { path, installPrecached: precache.some(url => url.replace(/^\.\//, '') === path), mentionedInIndex: index.includes(path) };
  });
  // The credential grep the brief asks for, run over the bytes a user receives.
  // Reported as an explicit list so a zero is a scanned zero, not an absence of
  // scanning, and so it stays readable even if the privacy script's aggregate
  // pass/fail is later reshaped.
  const scanned = emitted(artifact);
  const keyShaped = scanned.filter(file => KEY_SHAPED_LITERAL.test(readFileSync(file, 'utf8'))).map(file => relative(artifact, file));
  const providerTransport = scanned.filter(file => PROVIDER_BROWSER_TRANSPORT.test(readFileSync(file, 'utf8'))).map(file => relative(artifact, file));
  report.modes[mode] = { artifact, sha, privacy, maintenance, precacheUrls: precache.length,
    agentRuns: flags.GIMPSHOP_AGENT_RUNS !== '0',
    scannedFiles: scanned.length, keyShaped, providerTransport,
    agentLazyPrecached: precache.filter(url => url.includes('agent-lazy/')),
    hostedKillSwitch: readFileSync(resolve(artifact, 'sw.js'), 'utf8').includes('GIMPSHOP_HOSTED_KILL_SWITCH') };
  writeFileSync(resolve(output, 'matrix.json'), JSON.stringify(report, null, 2));
}
console.log(JSON.stringify(report, null, 2));
if (Object.values(report.modes).some(mode => mode.privacy.status !== 'passed' || mode.keyShaped.length > 0)) process.exitCode = 1;
