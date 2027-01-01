/** Owns one pinned Codex CLI process group and removes its private workspace before returning. */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, lstatSync, readlinkSync } from 'node:fs';
import { mkdir, open, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { isRecord } from '@/lib/guards';
import { generalImageModelRefusalCauseForStatus, type GeneralImageModelRefusalCause } from '@/lib/automation/generalImage/errors';
import { PlannerExecutableProfileError, verifyClaudeExecutable, recheckClaudeExecutable, type VerifiedClaudeExecutable } from './claudeCliProcess';
import { createPhotoScratchFolder, sweepPhotoScratchFoldersAtStart } from './photoScratchFolder';
export type { VerifiedClaudeExecutable } from './claudeCliProcess';
export interface CodexCliExecutableProfile { readonly version: string; readonly versionLine: string; readonly bytes: number; readonly sha256: string }
/** Matches the protocol preview cap (maxAssets + 1 + maxInspections * maxInspectionViews) so valid planner repair requests are not refused before dispatch. */
export const CODEX_CLI_MAX_IMAGES = GENERAL_IMAGE_LIMITS.maxAssets + 1 + GENERAL_IMAGE_LIMITS.maxInspections * GENERAL_IMAGE_LIMITS.maxInspectionViews;
const attachmentNamePattern = /^image-\d{2}\.(png|jpg|webp)$/;

export function codexImageName(ordinal: number, extension: string): string {
  const name = `image-${String(ordinal).padStart(2, '0')}.${extension === 'jpeg' ? 'jpg' : extension}`;
  if (!attachmentNamePattern.test(name)) throw new Error('Invalid image name.');
  return name;
}
/** Abort a silent Codex CLI turn after this many ms with zero output bytes on stdout; distinct from the overall turn timeout so slow streaming models are never cut short. */
export const CODEX_CLI_INACTIVITY_TIMEOUT_MS = 120_000;
export const CODEX_CLI_MIN_RETRY_WINDOW_MS = 5000;
export const CODEX_CLI_PROFILE: CodexCliExecutableProfile = Object.freeze({ version: '0.162.1', versionLine: 'codex-cli 0.162.1', bytes: 246_642_624, sha256: '74c6a6d263f40d65f99c27a815275f5b4ed0bcc2baecc396b4cf3255498bdfc0' });
export const CODEX_CLI_DEFAULT_EXECUTABLE = '/opt/homebrew/lib/node_modules/@openai/codex/node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex';
export const CODEX_CLI_EFFORTS = Object.freeze(['low', 'medium', 'high'] as const);
export type CodexCliEffort = typeof CODEX_CLI_EFFORTS[number];
export const CODEX_CLI_SERVICE_TIERS = Object.freeze(['default', 'fast'] as const);
export type CodexCliServiceTier = typeof CODEX_CLI_SERVICE_TIERS[number];
/** Default planner/critic speed tier: fast unless explicitly overridden to default. */
export const CODEX_CLI_DEFAULT_SERVICE_TIER: CodexCliServiceTier = 'fast';
/** Installed codex-cli (0.169.0) exposes `ultrafast` as the fastest `service_tier` on gpt-6.2-sol. */
export const CODEX_CLI_FAST_SERVICE_TIER = 'ultrafast' as const;
const CODEX_CLI_SPEED_FEATURES = new Set(['fast_mode', 'ultrafast_mode']);
export function codexCliServiceTierValue(tier: CodexCliServiceTier): 'default' | typeof CODEX_CLI_FAST_SERVICE_TIER {
  return tier === 'fast' ? CODEX_CLI_FAST_SERVICE_TIER : 'default';
}
export const CODEX_CLI_DISABLED_FEATURES: readonly string[] = Object.freeze(['shell_tool', 'unified_exec', 'view_image', 'apps', 'enable_mcp_apps', 'plugins', 'remote_plugin', 'browser_use', 'browser_use_external', 'computer_use', 'code_mode', 'code_mode_only', 'image_generation', 'artifact', 'memories', 'chronicle', 'multi_agent', 'hooks', 'standalone_web_search', 'fast_mode', 'ultrafast_mode', 'skill_search', 'tool_suggest', 'sleep_tool', 'goals', 'request_permissions_tool', 'default_mode_request_user_input', 'in_app_browser']);
const MAX_STDOUT = 4 * 1024 * 1024, MAX_STDERR = 256 * 1024;
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
function active(signal: AbortSignal, deadline: number): void { if (signal.aborted || performance.now() >= deadline) throw new Error('The planner operation was cancelled.'); }
function groupAbsent(pid: number): boolean { try { process.kill(-pid, 0); return false; } catch (error) { return isRecord(error) && error.code === 'ESRCH'; } }
function killGroup(pid: number, signal: NodeJS.Signals): void { try { process.kill(-pid, signal); } catch (error) { if (!isRecord(error) || error.code !== 'ESRCH') throw new Error('The planner process group could not be collected.'); } }
const ACCESS_WRITE = /\b(?:write|append|add_file|add_subdirectory|delete|delete_child|writeattr|writeextattr|writesecurity|chown)\b/;
/** Whether a macOS access list lets another account change one of `paths`; any doubt answers true. */
function accessListOpen(paths: readonly string[]): boolean {
  if (process.platform !== 'darwin') return false;
  // eslint-disable-next-line no-control-regex -- a line break in a name could hide or fake an entry line.
  if (paths.some(path => /[\u0000-\u001f\u007f]/.test(path))) return true;
  try {
    const mine = `user:${userInfo().username}`;
    const text = execFileSync('/bin/ls', ['-lde', '--', ...paths], { encoding: 'utf8', env: {}, timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] });
    return text.split('\n').filter(line => /^ \d+: /.test(line)).some(line => {
      const entry = /^ \d+: (.+?)(?: inherited)? (allow|deny) (.+)$/.exec(line);
      return entry === null || (entry[2] === 'allow' && entry[1] !== mine && ACCESS_WRITE.test(entry[3]!));
    });
  } catch { return true; }
}
/** Homebrew leaves its own folders writable by the `admin` group, who can replace its programs anyway; the Mac app accepts that too. */
export const HOMEBREW_TREE = Object.freeze({ prefixes: Object.freeze(['/opt/homebrew', '/usr/local']), group: 80 });
/**
 * The real path `path` leads to when only this account or root can change what it names, else null: every folder, link and
 * file on the way, through every link, is checked. The Mac app has its own copy (`desktop/src/aiCliCatalog.ts`);
 * `__fixtures__/ownPathCases.ts` tests both. `tree` lets one group write inside those folders too (`HOMEBREW_TREE`).
 */
export function resolveOwnPath(path: string, tree?: Readonly<{ prefixes: readonly string[]; group: number }>): string | null {
  if (!isAbsolute(path)) return null;
  const left = path.split('/'), passed = new Set<string>(), uid = process.getuid?.();
  const closed = (entry: string) => {
    const info = lstatSync(entry);
    if (info.uid !== 0 && info.uid !== uid) return null;
    const treeOnly = tree !== undefined && info.gid === tree.group && (info.mode & 0o002) === 0 && tree.prefixes.some(prefix => entry === prefix || entry.startsWith(`${prefix}/`));
    if (!info.isSymbolicLink() && (info.mode & 0o022) !== 0 && !treeOnly && (!info.isDirectory() || (info.mode & 0o1000) === 0)) return null;
    passed.add(entry);
    return info;
  };
  let at = '/', links = 0;
  try {
    if (closed(at) === null) return null;
    while (left.length > 0) {
      const name = left.shift()!;
      if (name === '' || name === '.') continue;
      if (name === '..') { at = dirname(at); continue; }
      const next = join(at, name), info = closed(next);
      if (info === null) return null;
      if (!info.isSymbolicLink()) { at = next; continue; }
      const target = readlinkSync(next);
      links += 1;
      if (target === '' || links > 32) return null;
      left.unshift(...target.split('/'));
      if (isAbsolute(target)) at = '/';
    }
  } catch { return null; }
  return accessListOpen([...passed]) ? null : at;
}
/** `searchPath` with the CLI's own folder first, so an npm script finds the `node` it was installed with; unchanged when another account could plant one there. */
function ownFolderFirst(searchPath: string, executable: string): string {
  const folder = resolveOwnPath(dirname(executable));
  if (!isAbsolute(executable) || folder === null || folder.includes(':')) return searchPath;
  // A link that leads nowhere counts: another account might create its target.
  const node = join(folder, 'node');
  if (lstatSync(node, { throwIfNoEntry: false }) !== undefined && resolveOwnPath(node) === null) return searchPath;
  return [folder, ...searchPath.split(':').filter(entry => entry !== folder)].join(':');
}
/** `executable` is the path the CLI was asked for by, before links: npm links `bin/codex` beside `node` to a script elsewhere. */
export function codexCliEnvironment(source: NodeJS.ProcessEnv = process.env, executable?: string): NodeJS.ProcessEnv {
  const value: NodeJS.ProcessEnv = {};
  for (const key of ['HOME', 'PATH', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TMPDIR', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS', 'CODEX_HOME']) if (source[key] !== undefined) value[key] = source[key];
  if (executable !== undefined && value.PATH !== undefined) value.PATH = ownFolderFirst(value.PATH, executable);
  return { ...value, NO_COLOR: '1' };
}
/**
 * The file of the person's sign-in, so that a run can have a home of its own with nothing else in it: codex reads their notes for it (AGENTS.md) out of its
 * home, and no switch keeps them out. Null where the sign-in is no file and no notes lie there; with notes there it throws, and nothing is sent.
 */
export function codexSignInAlone(env: NodeJS.ProcessEnv): string | null {
  const own = env.CODEX_HOME || join(env.HOME ?? homedir(), '.codex'), isThere = (name: string): boolean => existsSync(join(own, name));
  if (isThere('auth.json')) return join(own, 'auth.json');
  if (isThere('AGENTS.md') || isThere('AGENTS.override.md')) throw new Error('Codex would add the person’s own notes to the request.');
  return null;
}
export async function createCodexSubscriptionHome(workspace: string, authFile: string): Promise<string> {
  const home = join(workspace, 'home');
  await mkdir(home, { mode: 0o700 });
  // Codex resolves the link to use the native store and its refresh lock without copying credentials.
  await symlink(authFile, join(home, 'auth.json'));
  return home;
}
export class CodexCliCleanupUncertainError extends Error {
  constructor() { super('The planner version process could not be collected.'); this.name = 'CodexCliCleanupUncertainError'; }
}
export async function verifyCodexExecutable(path: string, signal: AbortSignal, deadline: number, profile: CodexCliExecutableProfile = CODEX_CLI_PROFILE): Promise<VerifiedClaudeExecutable> {
  const verified = await verifyClaudeExecutable(path, signal, deadline, profile);
  await recheckClaudeExecutable(verified, signal, deadline);
  const now = performance.now(), probeDeadline = Math.min(deadline, now + 5000), remaining = probeDeadline - now;
  if (signal.aborted || remaining < 100) throw new Error('The planner operation was cancelled.');
  const workEnd = Math.min(now + 4500, probeDeadline - Math.min(500, remaining / 2));
  const child = spawn(verified.path, ['--version'], { env: codexCliEnvironment(process.env, verified.requestedPath), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', size = 0, closed = false, code: number | null = null, failed = false;
  child.stdout.on('data', (chunk: Buffer) => { size += chunk.length; if (size <= 1024) output += chunk.toString('utf8'); else failed = true; });
  child.stderr.on('data', (chunk: Buffer) => { size += chunk.length; if (size > 1024) failed = true; });
  child.on('error', () => { failed = true; }); child.on('close', value => { closed = true; code = value; });
  while (!closed && !failed && !signal.aborted && performance.now() < workEnd) await sleep(10);
  const pid = child.pid ?? null;
  if (pid !== null && !groupAbsent(pid)) {
    try { killGroup(pid, 'SIGTERM'); } catch { failed = true; }
    const termEnd = Math.min(probeDeadline - 50, performance.now() + Math.min(250, Math.max(0, (probeDeadline - performance.now()) / 2)));
    while ((!closed || !groupAbsent(pid)) && performance.now() < termEnd) await sleep(10);
    if (!groupAbsent(pid)) try { killGroup(pid, 'SIGKILL'); } catch { failed = true; }
  }
  while ((!closed || pid !== null && !groupAbsent(pid)) && performance.now() < probeDeadline) await sleep(10);
  if (!closed || pid !== null && !groupAbsent(pid)) throw new CodexCliCleanupUncertainError();
  if (failed || signal.aborted || performance.now() >= workEnd || code !== 0) throw new Error('The planner executable version is not approved.');
  if (output !== profile.versionLine + '\n') throw new PlannerExecutableProfileError('The planner executable version is not approved.', verified.path, profile.bytes, profile.sha256, ` It reports ${JSON.stringify(output.trim().slice(0, 80))}; approved is ${JSON.stringify(profile.versionLine)}.`);
  return verified;
}
const ENGINE_INSTRUCTIONS_FILE = 'instructions.txt';
export function codexCliFeatureArguments(tier: CodexCliServiceTier): string[] {
  // Codex strips the ultrafast tier unless its speed features are available.
  return CODEX_CLI_DISABLED_FEATURES
    .filter(feature => tier !== 'fast' || !CODEX_CLI_SPEED_FEATURES.has(feature))
    .flatMap(feature => ['--disable', feature]);
}
export function codexCliArguments(input: { model: string; effort: CodexCliEffort; serviceTier?: CodexCliServiceTier; workspace: string; schemaPath: string; lastMessagePath: string; imagePaths: readonly string[]; subscriptionOnly?: boolean; nativeFileAuth?: boolean; engineInstructions?: boolean }): string[] {
  const serviceTier = input.serviceTier ?? CODEX_CLI_DEFAULT_SERVICE_TIER;
  if (!/^gpt-[a-z0-9.-]{1,80}$/.test(input.model) || !CODEX_CLI_EFFORTS.includes(input.effort) || !CODEX_CLI_SERVICE_TIERS.includes(serviceTier) || input.imagePaths.length > CODEX_CLI_MAX_IMAGES || !isAbsolute(input.workspace) || resolve(input.workspace) !== input.workspace) throw new Error('Invalid planner process configuration.');
  for (const path of [input.schemaPath, input.lastMessagePath, ...input.imagePaths]) {
    const rel = relative(input.workspace, path);
    if (!isAbsolute(path) || resolve(path) !== path || !rel || rel === '..' || rel.startsWith('../') || isAbsolute(rel)) throw new Error('Invalid planner workspace path.');
  }
  const codexTier = codexCliServiceTierValue(serviceTier);
  const serviceTierArg = `service_tier="${codexTier}"`;
  const fixed = ['exec', '--ignore-user-config', '--ignore-rules', '--strict-config', '--ephemeral', '--skip-git-repo-check', '--json', '--color', 'never', '--sandbox', 'read-only', '--cd', input.workspace, '-m', input.model, '-c', `model_reasoning_effort="${input.effort}"`, '-c', serviceTierArg, '-c', 'approval_policy="never"', '-c', 'web_search="disabled"'];
  fixed.push(...codexCliFeatureArguments(serviceTier));
  const exempt = new Set([12]);
  for (let index = 0; index < fixed.length; index += 1) {
    if (exempt.has(index)) continue;
    const isAllowedFastTier = serviceTier === 'fast' && fixed[index - 1] === '-c' && fixed[index] === serviceTierArg;
    const isDisabledSpeedFlag = fixed[index - 1] === '--disable' && CODEX_CLI_SPEED_FEATURES.has(fixed[index]!);
    if (/fast|flex|priority/i.test(fixed[index]!) && !isAllowedFastTier && !isDisabledSpeedFlag) throw new Error('Invalid planner speed.');
  }
  if (input.subscriptionOnly || input.nativeFileAuth) fixed.push('-c', 'forced_login_method="chatgpt"');
  if (input.nativeFileAuth) {
    fixed.push('-c', 'model_provider="openai"', '-c', 'cli_auth_credentials_store="file"', '-c', 'analytics.enabled=false',
      '-c', 'skills.bundled.enabled=false', '-c', 'suppress_unstable_features_warning=true', '--enable', 'skip_host_skill_discovery');
  }
  // The disposable cwd and clock add no photo evidence and break the shared prefix.
  if (input.engineInstructions) fixed.push('-c', `model_instructions_file="${ENGINE_INSTRUCTIONS_FILE}"`, '-c', 'include_environment_context=false');
  return [...fixed, '--output-schema', input.schemaPath, '-o', input.lastMessagePath, ...input.imagePaths.flatMap(path => ['--image', path])];
}
export interface CodexProcessReceipt { readonly pid: number | null; readonly exitCode: number | null; readonly seconds: number; readonly stdoutBytes: number; readonly stderrBytes: number; readonly lastMessageBytes: number; readonly signalFailures: number; readonly groupAbsent: boolean; readonly workspaceRemoved: boolean; readonly retainedWorkspace: string | null; readonly failure: 'spawn-error' | 'stdin-error' | 'output-limit' | 'last-message-limit' | 'aborted' | 'deadline' | 'inactivity' | 'cleanup-uncertain' | null }
export interface CodexProcessResult { readonly stdout: Uint8Array; readonly lastMessage: Uint8Array; readonly receipt: CodexProcessReceipt; /** Closed diagnostics from failed events. The failed stream itself is not returned. */ readonly usageLimited?: true; readonly providerHttpStatus?: number; readonly schemaRejected?: true }

export function codexProviderStatusCause(status: number | undefined): GeneralImageModelRefusalCause | null {
  return status === 402 ? 'provider-quota' : status === undefined ? null : generalImageModelRefusalCauseForStatus(status);
}

export function codexProcessRefusalCause(result: CodexProcessResult): GeneralImageModelRefusalCause | null {
  if (result.usageLimited) return 'provider-quota';
  if (result.schemaRejected) return 'schema-rejected';
  if (!result.receipt.groupAbsent || !result.receipt.workspaceRemoved) return null;
  if (result.receipt.failure === 'deadline') return 'turn-deadline';
  if (result.receipt.failure === 'inactivity' || result.receipt.failure === 'stdin-error') return 'provider-unavailable';
  return codexProviderStatusCause(result.providerHttpStatus);
}

function failedCodexSchemaRejected(stdout: string): boolean {
  return /invalid_json_schema|invalid schema for response_format/i.test(stdout.slice(0, 65_536));
}

function failedCodexProviderStatus(stdout: string): number | undefined {
  for (const line of stdout.trimEnd().split('\n').reverse()) {
    let event: unknown;
    try { event = JSON.parse(line); } catch { continue; }
    if (!isRecord(event) || (event.type !== 'error' && event.type !== 'turn.failed')) continue;
    const message = isRecord(event.error) ? event.error.message : event.message;
    const match = typeof message === 'string' ? /^(?:unexpected status|HTTP) ([45]\d\d)\b/i.exec(message) : null;
    if (match) return Number(match[1]);
  }
  return undefined;
}
export interface CodexProcessInput {
  readonly executable: VerifiedClaudeExecutable;
  readonly model: string;
  readonly effort: CodexCliEffort;
  readonly serviceTier?: CodexCliServiceTier;
  readonly subscriptionOnly?: boolean;
  readonly authFile?: string;
  readonly baseInstructions?: string;
  readonly prompt: string;
  readonly schemaText: string;
  readonly images: readonly { name: string; bytes: Uint8Array }[];
  readonly deadline: number;
  /** Maximum silence on stdout before treating the CLI as hung (default CODEX_CLI_INACTIVITY_TIMEOUT_MS). */
  readonly inactivityTimeoutMs?: number;
  readonly onStart?: (pid: number) => unknown;
  readonly beforeDispatch?: () => void;
}
export async function runCodexCliProcess(input: CodexProcessInput, signal: AbortSignal): Promise<CodexProcessResult> {
  active(signal, input.deadline);
  const inactivityTimeoutMs = input.inactivityTimeoutMs ?? CODEX_CLI_INACTIVITY_TIMEOUT_MS;
  if (!Number.isSafeInteger(inactivityTimeoutMs) || inactivityTimeoutMs < 50 || inactivityTimeoutMs > 900_000) throw new Error('Invalid planner process configuration.');
  void sweepPhotoScratchFoldersAtStart();
  const start = performance.now();
  const workspace = await createPhotoScratchFolder('codex-cli');
  let child: ReturnType<typeof spawn> | null = null;
  let pid: number | null = null, exitCode: number | null = null;
  let closed = false, absent = true, removed = false, stdoutBytes = 0, stderrBytes = 0, signalFailures = 0;
  let failure: CodexProcessReceipt['failure'] = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inactivityTimer: ReturnType<typeof setTimeout> | null = null;
  const chunks: Buffer[] = [];
  let lastMessage = Buffer.alloc(0), lastMessageBytes = 0;
  const stop = (reason: NonNullable<CodexProcessReceipt['failure']>) => {
    failure ??= reason;
    if (pid !== null) try { killGroup(pid, 'SIGTERM'); } catch { signalFailures += 1; }
  };
  const armInactivity = () => {
    if (inactivityTimer) clearTimeout(inactivityTimer);
    inactivityTimer = setTimeout(() => stop('inactivity'), inactivityTimeoutMs);
  };
  const abort = () => stop('aborted');
  const workEnd = input.deadline - 4000;
  try {
    const schemaPath = join(workspace, 'schema.json'), lastMessagePath = join(workspace, 'last-message.json');
    await writeFile(schemaPath, input.schemaText, { mode: 0o600, flag: 'wx' });
    await writeFile(lastMessagePath, '', { mode: 0o600, flag: 'wx' });
    if (input.baseInstructions !== undefined) {
      await writeFile(join(workspace, ENGINE_INSTRUCTIONS_FILE), input.baseInstructions, { mode: 0o600, flag: 'wx' });
    }
    const imagePaths: string[] = [];
    for (const image of input.images) {
      if (!attachmentNamePattern.test(image.name)) throw new Error('Invalid image name.');
      const imagePath = join(workspace, image.name);
      await writeFile(imagePath, image.bytes, { mode: 0o600, flag: 'wx' });
      imagePaths.push(imagePath);
    }
    const env = codexCliEnvironment(process.env, input.executable.requestedPath);
    const signIn = input.authFile ?? codexSignInAlone(env);
    if (signIn !== null) env.CODEX_HOME = await createCodexSubscriptionHome(workspace, signIn);
    const args = codexCliArguments({
      model: input.model, effort: input.effort, serviceTier: input.serviceTier, workspace, schemaPath, lastMessagePath, imagePaths,
      subscriptionOnly: input.subscriptionOnly, nativeFileAuth: input.authFile !== undefined, engineInstructions: input.baseInstructions !== undefined,
    });
    await recheckClaudeExecutable(input.executable, signal, workEnd);
    input.beforeDispatch?.();
    active(signal, workEnd);
    child = spawn(input.executable.path, args, { cwd: workspace, env, detached: true, stdio: 'pipe' });
    pid = child.pid ?? null; absent = false;
    if (pid !== null) try { void Promise.resolve(input.onStart?.(pid)).catch(() => undefined); } catch { /* Observers do not control the child. */ }
    child.once('close', code => { exitCode = code; closed = true; if (inactivityTimer) { clearTimeout(inactivityTimer); inactivityTimer = null; } });
    child.once('error', () => stop('spawn-error'));
    child.stdin!.on('error', () => stop('stdin-error'));
    child.stdout!.on('data', (chunk: Buffer) => {
      if (chunk.length > 0 && failure === null) armInactivity();
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_STDOUT) stop('output-limit'); else chunks.push(Buffer.from(chunk));
    });
    child.stderr!.on('data', (chunk: Buffer) => { stderrBytes += chunk.length; if (stderrBytes > MAX_STDERR) stop('output-limit'); });
    signal.addEventListener('abort', abort, { once: true });
    timer = setTimeout(() => stop('deadline'), Math.max(0, workEnd - performance.now()));
    armInactivity();
    if (signal.aborted) abort(); else child.stdin!.end(input.prompt);
    while (!closed && failure === null && performance.now() < workEnd) await sleep(10);
    if (!closed && failure === null) stop('deadline');
  } catch { failure ??= signal.aborted ? 'aborted' : performance.now() >= workEnd ? 'deadline' : 'spawn-error'; }
  finally {
    if (timer) clearTimeout(timer);
    if (inactivityTimer) clearTimeout(inactivityTimer);
    signal.removeEventListener('abort', abort);
    if (child) {
      if (pid !== null && !groupAbsent(pid)) {
        try { killGroup(pid, 'SIGTERM'); } catch { signalFailures += 1; }
        const termEnd = Math.min(performance.now() + 3000, input.deadline - 500);
        while ((!closed || !groupAbsent(pid)) && performance.now() < termEnd) await sleep(10);
        if (!groupAbsent(pid)) try { killGroup(pid, 'SIGKILL'); } catch { signalFailures += 1; }
      }
      const collectEnd = Math.min(performance.now() + 500, input.deadline);
      while ((!closed || pid !== null && !groupAbsent(pid)) && performance.now() < collectEnd) await sleep(10);
      absent = closed && (pid === null || groupAbsent(pid));
    }
    if (absent && failure === null && exitCode === 0) {
      try {
        const file = await open(join(workspace, 'last-message.json'), 'r');
        try {
          const info = await file.stat(); lastMessageBytes = info.size;
          if (!info.isFile() || info.size > 262_144) failure = 'last-message-limit';
          else { const buffer = Buffer.alloc(262_145); const read = await file.read(buffer, 0, buffer.length, 0); lastMessageBytes = read.bytesRead; if (read.bytesRead > 262_144) failure = 'last-message-limit'; else lastMessage = buffer.subarray(0, read.bytesRead); }
        } finally { await file.close(); }
      } catch { failure = 'spawn-error'; }
    }
    if (absent) {
      const remaining = Math.max(0, input.deadline - performance.now());
      let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
      try { removed = await Promise.race([rm(workspace, { recursive: true, force: false }).then(() => true, () => false), new Promise<boolean>(resolve => { cleanupTimer = setTimeout(() => resolve(false), remaining); })]); }
      finally { if (cleanupTimer !== undefined) clearTimeout(cleanupTimer); }
    }
    if (!absent || !removed) failure = 'cleanup-uncertain';
    else if (signal.aborted) failure = 'aborted';
    else if (performance.now() >= input.deadline) failure ??= 'deadline';
  }
  const receipt: CodexProcessReceipt = Object.freeze({ pid, exitCode, seconds: (performance.now() - start) / 1000, stdoutBytes, stderrBytes, lastMessageBytes, signalFailures, groupAbsent: absent, workspaceRemoved: removed, retainedWorkspace: removed ? null : workspace, failure });
  const succeeded = failure === null && exitCode === 0;
  const stdout = Buffer.concat(chunks);
  const stdoutHead = succeeded ? '' : stdout.subarray(0, 65_536).toString('utf8');
  const usageLimited = !succeeded && /hit your usage limit/i.test(stdoutHead);
  const schemaRejected = !succeeded && failedCodexSchemaRejected(stdoutHead);
  const providerHttpStatus = succeeded ? undefined : failedCodexProviderStatus(stdout.toString('utf8'));
  return Object.freeze({ stdout: succeeded ? stdout : new Uint8Array(), lastMessage: succeeded ? lastMessage : new Uint8Array(), receipt, ...(usageLimited ? { usageLimited: true as const } : {}), ...(schemaRejected ? { schemaRejected: true as const } : {}), ...(providerHttpStatus === undefined ? {} : { providerHttpStatus }) });
}
