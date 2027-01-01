// The `ai` section: runs the person's own installed AI command-line tools (codex, claude, agy) and local models
// (ollama) for an Ask planner/critic turn, so a desktop person can use the CLIs they already signed in to.
//
// What leaves the device is what the chosen CLI sends to its own provider, under the login the person set up in
// that CLI (docs/adr/0267-draft-adr-the-person-s-own-ai-command-line-tools-as-an-ask.md). This section never reads a CLI's config or credentials.
//
// - `ai.list` answers the catalogue (aiCliCatalog.ts) with each CLI's status (`needs-check` for codex); paths never
//   cross IPC. Listing never runs codex in the person's own codex home (that probe uses their sign-in); each codex
//   `ai.run` does, immediately before the run.
// - `ai.run` starts only a runner the catalogue found, by its path and a fixed argument array per runner that no
//   shell takes apart (spawnTied.ts). The prompt goes on stdin, never argv. The environment is an allowlist: no provider
//   key variable is inherited, so a CLI uses its own login rather than an API key the app happens to have.
// - Images are written as 0600 files inside a private `mkdtemp` folder (the run's working directory) and the folder
//   is removed on every outcome.
// - The child runs in its own process group. The timeout (`timeoutMs`) and `ai.cancel` send SIGTERM to that group,
//   then SIGKILL after a grace, and so does the end of this app, however it comes. Nothing else is ever signalled.
// - stdout is capped; stderr is drained and dropped. Every failure is a coded `DesktopSectionError`: no stderr, path,
//   prompt or reply text crosses IPC or reaches a log.
// - A run that asks for `pieces` also sends the answer's text as it arrives (`ai.wrote`), to the app's own page only.
//   claude and ollama write in pieces; codex and agy give everything at the end, and then no piece is sent.
// - Which renderer code may call `ai.run` (a person's Ask turn only, under its own consent grant) is pinned in
//   src/lib/automation/provider/desktopCliProviderTurn.ts.

import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { existsSync } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import * as nodePath from 'node:path';
import { StringDecoder } from 'node:string_decoder';

import { isPlanUsedUp, planBackAt } from '../../../scripts/generalImageWorker/claudePlanLimit';
import { DESKTOP_MAX_AI_REPLY_LENGTH, type DesktopAiRunRequest } from '../../../src/lib/platform/host/desktopBridgeContract';
import { CLAUDE_ALONE } from '../claudeAlone';
import { canRunCli, codexRunOverrides, codexToolsCleared, detectAiCatalog, nodeCatalogDeps, scrubbedEnvironment, type AiCatalog, type CatalogEntry } from '../aiCliCatalog';
import { DesktopSectionError, type DesktopSection, type SectionContext } from '../ipcRouter';
import { imageExtension } from '../pictureKind';
import { spawnTied } from '../spawnTied';
import { sweepStaleTempFolders } from '../staleTempFolders';

export const MAX_IN_FLIGHT = 2;
/** Raw stdout a run may produce (claude's stream-json is wordier than its reply). */
export const MAX_STDOUT_BYTES = 4 * 1024 * 1024;
/** Between SIGTERM and SIGKILL. */
export const KILL_GRACE_MS = 2000;
/** So long a command that has said its whole answer may take to end by itself: it mostly takes half a second, in which nobody has to wait for it. */
export const LEAVE_MS = 1500;
/** A catalogue older than this is detected again before a run. */
export const CATALOG_TTL_MS = 60_000;
const TEMP_PREFIX = 'gimpshop-ai-';
const LAST_MESSAGE_FILE = 'reply.txt';

export type SpawnLike = (file: string, args: readonly string[], options: SpawnOptions) => ChildProcess;

export interface AiDeps {
  readonly platform: NodeJS.Platform;
  readonly detect: () => Promise<AiCatalog>;
  /** Whether a codex run with this model is clean now (aiCliCatalog.ts `codexToolsCleared`; own home re-probed per call). */
  readonly codexCleared: (entry: CatalogEntry, model: string | undefined) => Promise<boolean>;
  readonly spawn: SpawnLike;
  /** The environment for the CLI at `file`. */
  readonly env: (file: string) => Record<string, string>;
  /** Where codex keeps its sign-in, and the person's own notes for it. */
  readonly codexHome: () => string;
  readonly makeTempDir: () => Promise<string>;
  readonly removeDir: (path: string) => Promise<void>;
  /** Signals a whole process group; never throws. */
  readonly killGroup: (pid: number, signal: NodeJS.Signals) => void;
  readonly now: () => number;
  /** What claude reads: the words and the pictures of a question. */
  readonly claudeInput: (prompt: string, images: readonly Uint8Array[], runId: string, version: string) => string;
  /** What else `claude` is told in its environment, such as how long it keeps what it read. */
  readonly claudeEnv?: (runId: string) => Readonly<Record<string, string>>;
  /** Hears all that a `claude` said which ended by itself without an answer. */
  readonly claudeFailed?: (runId: string, stdout: string) => void;
  /** Between SIGTERM and SIGKILL. */
  readonly graceMs: number;
  /** LEAVE_MS. */
  readonly leaveMs: number;
  /** The very last step before a command starts, when its list, files and words are ready. Where it throws, nothing starts. */
  readonly mayStart?: (runId: string) => Promise<void>;
}

export function nodeDeps(): AiDeps {
  return {
    platform: process.platform,
    detect: () => detectAiCatalog(),
    codexCleared: (entry, model) => codexToolsCleared(nodeCatalogDeps(), entry.path, entry.version ?? '', model),
    spawn: (file, args, options) => {
      if (!canRunCli(file)) throw new DesktopSectionError('failed');
      return spawnTied(file, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
    },
    env: file => scrubbedEnvironment(process.env, file),
    codexHome: () => nodePath.join(homedir(), '.codex'),
    makeTempDir: () => nodeFs.mkdtemp(nodePath.join(tmpdir(), TEMP_PREFIX)),
    removeDir: path => nodeFs.rm(path, { recursive: true, force: true }),
    killGroup: (pid, signal) => { try { process.kill(-pid, signal); } catch { /* The group is already gone. */ } },
    now: () => Date.now(),
    claudeInput,
    graceMs: KILL_GRACE_MS,
    leaveMs: LEAVE_MS,
  };
}

// --- Images ---------------------------------------------------------------------------------------

export { imageExtension };

// --- Per-runner arguments and replies ----------------------------------------------------------------

export interface RunPlan {
  readonly args: readonly string[];
  /** What is written to stdin. */
  readonly stdin: string;
  /** Turns the captured stdout (and, for codex, the last-message file) into the reply text; null when unusable. */
  readonly reply: (stdout: string, lastMessage: string | null) => string | null;
  /** codex writes its final message here (relative to the run folder). */
  readonly lastMessageFile?: string;
  /** Reads the answer's text out of stdout while it comes; missing where the command writes nothing before the end. */
  readonly pieces?: () => (chunk: string) => string;
}

/** Control and escape characters out, newlines and tabs kept. */
export function cleanText(text: string): string {
  return withoutControls(text).trim();
}
function withoutControls(text: string): string {
  // eslint-disable-next-line no-control-regex -- stripping terminal escapes and control characters is the point.
  return text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/gu, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/gu, '');
}

/** Hears when the whole answer has been said, piece of output by piece. One that says a failure is waited for to its end: how it ends tells what it was. */
export function claudeHasAnswered(): (said: string) => boolean {
  let rest = '';
  return (said) => {
    const lines = (rest + said).split('\n');
    rest = lines.pop()!;
    return lines.some((line) => line.includes('"result"') && claudeStreamResult(line) !== null);
  };
}
/** The `result` text of claude's stream-json output; null unless it is one successful result event. */
export function claudeStreamResult(stdout: string): string | null {
  let result = null as string | null;
  for (const line of stdout.split('\n')) {
    if (!line.trim().startsWith('{')) continue;
    try {
      const event = JSON.parse(line) as { type?: unknown; subtype?: unknown; is_error?: unknown; result?: unknown };
      if (event.type === 'result') {
        if (event.subtype !== 'success' || event.is_error !== false || typeof event.result !== 'string') return null;
        result = event.result;
      }
    } catch {
      // Not an event line.
    }
  }
  return result;
}

/** The new text in claude's partial messages. A line may come in two chunks; its rest waits for the next. */
export function claudePieces(): (chunk: string) => string {
  let rest = '';
  return (chunk) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop()!;
    return lines.map((line) => {
      if (!line.includes('"text_delta"')) return '';
      try {
        const { event, type } = JSON.parse(line) as { type?: unknown; event?: { type?: unknown; delta?: { type?: unknown; text?: unknown } } };
        return type === 'stream_event' && event?.type === 'content_block_delta' && event.delta?.type === 'text_delta' && typeof event.delta.text === 'string' ? withoutControls(event.delta.text) : '';
      } catch { return ''; }
    }).join('');
  };
}

/** Tries without any answer before a run is ended: by then about nine seconds have gone, and the command would go on for two minutes. */
const TRIES_WITHOUT_ANSWER = 5;
/** True once claude has said that often in a row that nobody answered at all. A service that answers, if only "busy" (429, 529), has a status. */
export function claudeIsOffline(): (chunk: string) => boolean {
  let rest = '', tries = 0;
  return (chunk) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop()!;
    for (const line of lines) {
      if (line.includes('"stream_event"')) { tries = 0; continue; }
      if (!line.includes('"api_retry"')) continue;
      try {
        const event = JSON.parse(line) as { type?: unknown; subtype?: unknown; error_status?: unknown };
        if (event.type === 'system' && event.subtype === 'api_retry') tries = event.error_status === null ? tries + 1 : 0;
      } catch { /* Not an event line. */ }
    }
    return tries >= TRIES_WITHOUT_ANSWER;
  };
}

/** codex runs with these features off; defined beside the tools probe that proves them (aiCliCatalog.ts). */
export { CODEX_TOOLS_OFF } from '../aiCliCatalog';

/**
 * codex reads the person's notes for it (AGENTS.md) out of its home folder, and no switch keeps them out. So it gets an empty home with nothing but a link
 * to its sign-in. Where the sign-in is no file, it can only run in its own home, and does so when no notes lie there.
 */
async function codexAlone(folder: string, own: string): Promise<Record<string, string>> {
  const isThere = (name: string): boolean => existsSync(nodePath.join(own, name));
  if (!isThere('auth.json')) { if (['AGENTS.md', 'AGENTS.override.md'].some(isThere)) throw new DesktopSectionError('own-notes'); return {}; }
  const home = nodePath.join(folder, 'codex-home');
  await nodeFs.mkdir(home, { mode: 0o700 });
  await nodeFs.symlink(nodePath.join(own, 'auth.json'), nodePath.join(home, 'auth.json'));
  return { CODEX_HOME: home };
}

/** For a question that says all of it itself. */
const ONLY_ANSWER = 'You answer one question of a photo editor, in just the form it asks for.';

/** Image files are referenced by their name inside the run folder (the working directory), never by full path. */
export function planRun(entry: CatalogEntry, request: Pick<DesktopAiRunRequest, 'effort' | 'model' | 'pieces' | 'prompt' | 'system'>, imageNames: readonly string[]): RunPlan {
  const model = request.model;
  switch (entry.kind) {
    case 'codex': {
      const overrides = codexRunOverrides(model ?? undefined);
      if (overrides === null) throw new DesktopSectionError('bad-request');
      return {
        args: [
          'exec', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules', '--color', 'never',
          '--sandbox', 'read-only', ...overrides,
          ...imageNames.flatMap(name => ['--image', name]),
          '--output-last-message', LAST_MESSAGE_FILE,
          '-',
        ],
        stdin: request.prompt,
        lastMessageFile: LAST_MESSAGE_FILE,
        reply: (stdout, lastMessage) => (lastMessage !== null ? lastMessage : stdout),
      };
    }
    case 'claude':
      return {
        args: [
          '--print', '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--disable-slash-commands',
          '--no-session-persistence', '--permission-mode', 'dontAsk', '--max-turns', '1',
          ...(model ? ['--model', model] : []),
          ...(request.effort ? ['--effort', request.effort] : []),
          // Without the person's settings no hooks, language or style of theirs join in, and with a sentence of ours none of the command's own.
          '--system-prompt', request.system || ONLY_ANSWER, '--setting-sources', '',
          '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', ...(request.pieces ? ['--include-partial-messages'] : []),
        ],
        stdin: '', // Filled in by `run`, which has the image bytes.
        reply: stdout => claudeStreamResult(stdout),
        pieces: claudePieces,
      };
    case 'agy':
      return {
        args: ['-p', '--output-format', 'text', '--sandbox', ...(imageNames.length ? ['--add-dir', '.'] : []), ...(model ? ['--model', model] : [])],
        stdin: imageNames.length ? `${request.prompt}\n\nImages in this folder: ${imageNames.join(', ')}` : request.prompt,
        reply: stdout => stdout,
      };
    case 'ollama':
      return {
        args: ['run', entry.model!, '--nowordwrap'],
        stdin: imageNames.length ? `${request.prompt}\n${imageNames.map(name => `./${name}`).join(' ')}` : request.prompt,
        reply: stdout => stdout,
        pieces: () => withoutControls,
      };
  }
}

const CLAUDE_MEDIA = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' } as const;
/** A picture as a base64 content block. */
export const claudePicture = (bytes: Uint8Array) => ({
  type: 'image', source: { type: 'base64', media_type: CLAUDE_MEDIA[imageExtension(bytes)!], data: Buffer.from(bytes).toString('base64') },
} as const);
/** claude's stream-json user message. */
export const claudeMessage = (content: readonly unknown[]): string => `${JSON.stringify({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content } })}\n`;
/** The images, and then the prompt. */
export const claudeInput = (prompt: string, images: readonly Uint8Array[]): string => claudeMessage([...images.map(claudePicture), { type: 'text', text: prompt }]);

// --- The section ------------------------------------------------------------------------------------

interface ActiveRun {
  /** Its answer is whole, and its command is on its way out. */
  isLeaving: boolean;
  stop(reason: 'cancelled' | 'shutdown'): void;
}

export function createSection(context: SectionContext, overrides: Partial<AiDeps> = {}): DesktopSection {
  const deps: AiDeps = { ...nodeDeps(), ...overrides };
  const active = new Map<string, ActiveRun>(), leaving = new Set<Promise<void>>();
  let catalog = null as { at: number; value: AiCatalog } | null;
  let detecting = null as Promise<AiCatalog> | null;

  const currentCatalog = async (fresh: boolean): Promise<AiCatalog> => {
    if (!fresh && catalog !== null && deps.now() - catalog.at < CATALOG_TTL_MS) return catalog.value;
    detecting ??= deps.detect().then((value) => { catalog = { at: deps.now(), value }; return value; }).finally(() => { detecting = null; });
    return detecting;
  };

  const run = async (request: DesktopAiRunRequest): Promise<{ text: string }> => {
    if (deps.platform === 'win32') throw new DesktopSectionError('unavailable');
    if (active.has(request.runId)) throw new DesktopSectionError('exists');
    if ([...active.values()].filter((one) => !one.isLeaving).length >= MAX_IN_FLIGHT) throw new DesktopSectionError('unavailable');
    const images = request.images ?? [];
    const extensions = images.map(imageExtension);
    if (extensions.some(extension => extension === null)) throw new DesktopSectionError('bad-request');

    // Reserve the run id before the first await so a second run or a cancel sees it.
    let stopReason = null as 'cancelled' | 'shutdown' | 'timeout' | 'too-large' | 'offline' | null;
    let stopChild = (): void => undefined;
    const handle: ActiveRun = { isLeaving: false, stop: (reason) => { stopReason ??= reason; stopChild(); } };
    active.set(request.runId, handle);
    let folder = null as string | null, gone = Promise.resolve();
    try {
      const entry = (await currentCatalog(false).catch(() => { throw new DesktopSectionError('failed'); })).runnable.get(request.id);
      if (!entry) throw new DesktopSectionError('not-found');
      if (entry.kind === 'ollama' && request.model !== undefined && request.model !== entry.model) throw new DesktopSectionError('bad-request');
      // A codex run only on a model whose own tool list was probed clean; never a silent fallback to another model.
      // This is where the own-home probe runs: after the consent grant, fresh before every codex run (never cached).
      if (entry.kind === 'codex' && !(await deps.codexCleared(entry, request.model).catch(() => false))) throw new DesktopSectionError('unavailable');
      if (stopReason !== null) throw new DesktopSectionError('cancelled');
      folder = await deps.makeTempDir().catch(() => { throw new DesktopSectionError('failed'); });
      const names: string[] = [];
      for (const [index, bytes] of images.entries()) {
        const name = `image-${index + 1}.${extensions[index]!}`;
        await nodeFs.writeFile(nodePath.join(folder, name), bytes, { flag: 'wx', mode: 0o600 }).catch(() => { throw new DesktopSectionError('failed'); });
        names.push(name);
      }
      const plan = planRun(entry, request, names), alone = entry.kind === 'claude' ? { ...CLAUDE_ALONE, ...deps.claudeEnv?.(request.runId) } : entry.kind === 'codex' ? await codexAlone(folder, deps.codexHome()).catch((error: unknown) => { throw error instanceof DesktopSectionError ? error : new DesktopSectionError('failed'); }) : {};
      const stdin = entry.kind === 'claude' ? deps.claudeInput(request.prompt, images, request.runId, entry.version ?? '') : plan.stdin;
      await deps.mayStart?.(request.runId);
      if (stopReason !== null) throw new DesktopSectionError('cancelled');

      const outcome = await new Promise<{ stdout: string; code: number | null }>((resolve, reject) => {
        let child: ChildProcess;
        try {
          child = deps.spawn(entry.path, plan.args, {
            cwd: folder!, env: { ...deps.env(entry.path), ...alone }, shell: false, detached: true, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
          });
        } catch {
          reject(new DesktopSectionError('failed'));
          return;
        }
        let isGone = (): void => undefined;
        gone = new Promise((done) => { isGone = done; });
        const hasAnswered = entry.kind === 'claude' ? claudeHasAnswered() : null;
        const chunks: Buffer[] = [], decoder = new StringDecoder('utf8'), piecesOf = request.pieces ? plan.pieces?.() : undefined, isOffline = entry.kind === 'claude' ? claudeIsOffline() : null;
        let bytes = 0;
        let exited = false;
        let killTimer = null as ReturnType<typeof setTimeout> | null, leaveTimer = null as ReturnType<typeof setTimeout> | null;
        const terminate = () => {
          if (exited || child.pid === undefined) return;
          deps.killGroup(child.pid, 'SIGTERM');
          killTimer ??= setTimeout(() => { if (child.pid !== undefined) deps.killGroup(child.pid, 'SIGKILL'); }, deps.graceMs);
        };
        stopChild = terminate;
        const deadline = setTimeout(() => { stopReason ??= 'timeout'; terminate(); }, request.timeoutMs);
        child.stdout!.on('data', (chunk: Buffer) => {
          bytes += chunk.byteLength;
          if (bytes > MAX_STDOUT_BYTES) { stopReason ??= 'too-large'; terminate(); return; }
          chunks.push(chunk);
          const said = decoder.write(chunk), text = piecesOf?.(said) ?? '';
          if (isOffline?.(said)) { stopReason ??= 'offline'; terminate(); return; }
          if (text !== '' && stopReason === null) context.emit('ai.wrote', { runId: request.runId, text });
          if (handle.isLeaving || stopReason !== null || !hasAnswered?.(said)) return;
          handle.isLeaving = true;
          clearTimeout(deadline);
          leaveTimer = setTimeout(terminate, deps.leaveMs);
          resolve({ stdout: Buffer.concat(chunks).toString('utf8'), code: 0 });
        });
        child.stderr!.on('data', () => undefined);
        child.stdin!.on('error', () => undefined);
        child.on('error', () => {
          // A spawn that never started emits no 'close'.
          if (child.pid !== undefined) return;
          clearTimeout(deadline);
          isGone();
          reject(new DesktopSectionError('failed'));
        });
        child.on('close', (code) => {
          exited = true;
          clearTimeout(deadline);
          if (killTimer !== null) clearTimeout(killTimer);
          if (leaveTimer !== null) clearTimeout(leaveTimer);
          // Anything the CLI left running in its own group goes with it, at once.
          if (child.pid !== undefined) deps.killGroup(child.pid, 'SIGKILL');
          isGone();
          resolve({ stdout: Buffer.concat(chunks).toString('utf8'), code });
        });
        if (stopReason !== null) terminate();
        child.stdin!.end(stdin);
      });

      if (stopReason === 'timeout') throw new DesktopSectionError('timeout');
      if (stopReason === 'too-large' || stopReason === 'offline') throw new DesktopSectionError(stopReason);
      if (stopReason !== null) throw new DesktopSectionError('cancelled');
      const isUnanswered = entry.kind === 'claude' && (outcome.code !== 0 || plan.reply(outcome.stdout, null) === null);
      if (isUnanswered) deps.claudeFailed?.(request.runId, outcome.stdout);
      if (isUnanswered && isPlanUsedUp(outcome.stdout)) throw new DesktopSectionError('plan-used-up', planBackAt(outcome.stdout, Date.now()) ?? undefined);
      if (outcome.code !== 0) throw new DesktopSectionError('failed');
      let lastMessage = null as string | null;
      if (plan.lastMessageFile !== undefined) {
        const path = nodePath.join(folder, plan.lastMessageFile);
        const size = await nodeFs.lstat(path).then(info => (info.isFile() ? info.size : -1), () => -1);
        if (size > MAX_STDOUT_BYTES) throw new DesktopSectionError('too-large');
        if (size >= 0) lastMessage = await nodeFs.readFile(path, 'utf8').catch(() => null);
      }
      const raw = plan.reply(outcome.stdout, lastMessage);
      const text = raw === null ? '' : cleanText(raw);
      if (text.length === 0) throw new DesktopSectionError('failed');
      if (text.length > DESKTOP_MAX_AI_REPLY_LENGTH) throw new DesktopSectionError('too-large');
      return { text };
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'desktopCode' in error) throw error;
      throw new DesktopSectionError('failed');
    } finally {
      const clear = async (): Promise<void> => {
        active.delete(request.runId);
        if (folder !== null) await deps.removeDir(folder).catch(() => undefined);
      };
      // Until its command is gone, a run is found by its number, and its folder is the command's.
      if (!handle.isLeaving) await clear();
      else { const last = gone.then(clear); leaving.add(last); void last.finally(() => { leaving.delete(last); }); }
    }
  };

  return {
    handlers: {
      'ai.list': async () => {
        const value = await currentCatalog(true).catch(() => { throw new DesktopSectionError('failed'); });
        // Status comes from the catalogue's needsCheck (filled at detection from the empty-home probe only); nothing
        // new runs here, and only the closed status value crosses IPC.
        const needsCheck = new Set<string>(value.needsCheck);
        return {
          clis: value.clis.map(cli => ({ id: cli.id, version: cli.version, status: needsCheck.has(cli.id) ? 'needs-check' as const : 'offered' as const })),
          local: value.local,
        };
      },
      'ai.run': request => run(request),
      'ai.cancel': ({ runId }) => {
        active.get(runId)?.stop('cancelled');
        return null;
      },
    },
    start: () => { sweepStaleTempFolders(tmpdir(), TEMP_PREFIX); },
    /** Settles when also those are gone whose answer was whole. */
    stop: async () => {
      for (const handle of active.values()) handle.stop('shutdown');
      await Promise.all(leaving);
    },
  };
}
