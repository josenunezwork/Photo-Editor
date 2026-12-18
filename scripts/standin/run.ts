/**
 * The scripted group run, by hand only (never in verify, a gate, a lane's checks or CI):
 *
 *   npm run flow:group -- [--scenario default] [--page-port 5173] [--engine-port 48732] [--out <dir>] [--check]
 *
 * Starts the stand-in engine and an engine build of the dev server on free loopback ports, prints the numbered steps an
 * agent with a browser tool follows (steps.ts), waits for the page record the last step writes, then prints the five
 * numbers (report.ts), writes report.json and stops everything it started: on a pass, a fail, a timeout, Ctrl-C or a
 * crash. `--check` starts both, checks that the page and its helper modules are served and that the engine pairs with
 * the page's origin, and stops. Exit 0 only when every number and check holds.
 *
 * Runs on import (vite-node's argv names vite-node, so a file cannot both export and detect that it is the entry).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { STANDIN_LABEL } from './backend';
import { startStandinFlow, type StandinFlow } from './flow';
import { computeFlowReport, formatFlowReport, type StandinPageRecord } from './report';
import { formatFlowSteps, parseFlowArguments, type FlowOptions } from './steps';

const POLL_MS = 1000;
const say = (line: string) => { process.stdout.write(`${line}\n`); };

/** A loopback request with the page's Origin and an exact Host, as a browser on the page would send it. */
function engineCall(port: number, origin: string, path: string, bearer: string | null, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolvePromise, reject) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    const req = httpRequest({
      host: '127.0.0.1', port, path, method: text === undefined ? 'GET' : 'POST',
      headers: {
        host: `127.0.0.1:${port.toString()}`, origin,
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        ...(text === undefined ? {} : { 'content-type': 'application/json' }),
      },
    }, response => {
      let data = '';
      response.setEncoding('utf8').on('data', (chunk: string) => { data += chunk; }).on('end', () => {
        let parsed: Record<string, unknown> = {};
        try { parsed = data ? JSON.parse(data) as Record<string, unknown> : {}; } catch { /* Not JSON. */ }
        resolvePromise({ status: response.statusCode ?? 0, body: parsed });
      });
    });
    req.setTimeout(10_000, () => req.destroy(new Error(`${path} timed out`)));
    req.on('error', reject);
    req.end(text);
  });
}

/** The page answers, its two helper modules are served as code, and the engine pairs for the page's origin. */
async function selfCheck(flow: StandinFlow): Promise<string[]> {
  const failures: string[] = [];
  const served = async (path: string) => {
    const response = await fetch(new URL(path, flow.pageUrl), { signal: AbortSignal.timeout(60_000) });
    const type = response.headers.get('content-type') ?? '';
    const ok = response.ok && (path === '/' ? type.includes('html') : type.includes('javascript'));
    say(`${ok ? 'ok  ' : 'FAIL'} page serves ${path} (${response.status.toString()} ${type})`);
    if (!ok) failures.push(`page did not serve ${path}`);
  };
  await served('/');
  await served('/scripts/standin/pageRun.ts');
  await served('/scripts/standin/pageSeed.ts');
  const origin = flow.pageUrl.replace(/\/$/, '');
  const serviceToken = new URL(flow.engine.link).hash.replace('#engine=', '');
  const discover = await engineCall(flow.enginePort, origin, '/v1/discover', null);
  const challenge = typeof discover.body.challenge === 'string' ? discover.body.challenge : null;
  const connect = challenge ? await engineCall(flow.enginePort, origin, '/v1/connect', serviceToken, { challenge }) : null;
  const paired = typeof connect?.body.token === 'string' ? connect.body.token : null;
  const status = paired ? await engineCall(flow.enginePort, origin, '/v1/status', paired) : null;
  const pairedOk = status?.status === 200 && status.body.workerId === 'replay-engine';
  say(`${pairedOk ? 'ok  ' : 'FAIL'} engine pairs for ${origin}: discover ${discover.status.toString()}, connect ${String(connect?.status ?? '-')}, status ${String(status?.status ?? '-')} as ${String(status?.body.workerId ?? '-')}`);
  if (!pairedOk) failures.push('the engine did not pair for the page origin');
  const refused = await engineCall(flow.enginePort, 'http://127.0.0.1:1', '/v1/status', paired);
  say(`${refused.status === 403 ? 'ok  ' : 'FAIL'} another origin is refused (${refused.status.toString()})`);
  if (refused.status !== 403) failures.push('another origin was not refused');
  return failures;
}

function readPageRecord(path: string): StandinPageRecord | null {
  if (!existsSync(path)) return null;
  const text = readFileSync(path, 'utf8').trim();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as unknown;
    // The browser tool may hand back the JSON text as a JSON string; accept that once.
    const value = typeof parsed === 'string' ? JSON.parse(parsed) as unknown : parsed;
    return value && typeof value === 'object' && (value as { version?: unknown }).version === 1 ? value as StandinPageRecord : null;
  } catch {
    return null;
  }
}

async function waitForPageRecord(path: string, timeoutMs: number, stopping: () => boolean): Promise<StandinPageRecord | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !stopping()) {
    const record = readPageRecord(path);
    if (record) return record;
    await new Promise(resolvePromise => setTimeout(resolvePromise, POLL_MS));
  }
  return null;
}

async function main(options: FlowOptions): Promise<number> {
  say(`${STANDIN_LABEL}. No credentials are read and no provider requests are made.`);
  // Until the flow is up, a signal just exits: the engine lives in this process and flow.ts's exit hook ends a dev
  // server that was still starting.
  const early = () => process.exit(130);
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
  for (const signal of signals) process.once(signal, early);
  const flow = await startStandinFlow(options, undefined, say);
  for (const signal of signals) process.removeListener(signal, early);
  let stopping = false;
  let finished: Promise<number> | null = null;
  // Once only: a signal and the main path can both reach here.
  const finish = (code: number): Promise<number> => finished ??= (async () => {
    stopping = true;
    const ports = await flow.stop();
    say(`stopped: dev server and stand-in engine; page port ${flow.pagePort.toString()} ${ports.pagePortFree ? 'free' : 'STILL ANSWERING'}, engine port ${flow.enginePort.toString()} ${ports.enginePortFree ? 'free' : 'STILL ANSWERING'}`);
    return ports.pagePortFree && ports.enginePortFree ? code : 1;
  })();
  // `on`, not `once`: a second Ctrl-C while stopping must not fall to the default action and leave the dev server's
  // detached group running; repeats wait for the same stop.
  for (const signal of signals) process.on(signal, () => { void finish(1).then(() => process.exit(130)); });
  try {
    if (options.check) {
      const failures = await selfCheck(flow);
      return await finish(failures.length === 0 ? 0 : 1);
    }
    const steps = formatFlowSteps({ pageUrl: flow.pageUrl, linkFile: flow.files.link, pageRecordFile: flow.files.page, scenario: options.scenario });
    writeFileSync(flow.files.steps, `${steps}\n`, 'utf8');
    say(`Run folder: ${options.out}\nSteps (also in ${flow.files.steps}):\n${steps}\nWaiting for ${flow.files.page} (up to ${Math.round(options.timeoutMs / 60_000).toString()} min; Ctrl-C stops everything).`);
    const page = await waitForPageRecord(flow.files.page, options.timeoutMs, () => stopping);
    if (!page) {
      say(`No page record arrived at ${flow.files.page}; nothing to report.`);
      return await finish(1);
    }
    const ledgers = page.assignmentIds.flatMap(id => {
      const snapshot = flow.engine.service.spendLedgerSnapshot?.(id);
      return snapshot ? [snapshot] : [];
    });
    const journal = flow.engine.journal.entries();
    const report = computeFlowReport(page, journal, ledgers);
    writeFileSync(flow.files.report, `${JSON.stringify({ scenario: options.scenario, report, page, ledgers, journal }, null, 2)}\n`, 'utf8');
    say(formatFlowReport(report));
    say(`Report: ${flow.files.report}`);
    return await finish(report.ok ? 0 : 1);
  } catch (error) {
    say(`The run failed: ${error instanceof Error ? error.message : String(error)}`);
    return await finish(1);
  }
}

let options: FlowOptions;
try {
  options = parseFlowArguments(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(2);
}
main(options).then(code => process.exit(code), (error: unknown) => {
  process.stderr.write(`The run did not start: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
