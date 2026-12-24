import { sayRequestLeaves } from '../quality/neverSent';

/**
 * The one process that holds the provider key for a paid outline. It is started only through the key wrapper (see
 * `sendViaAiKeys` in `quality/paidDoor.ts`), reads one request body on stdin, posts it, and prints `{ httpStatus, body }` as JSON.
 * The key is read from the environment the wrapper sets and is never printed, logged or returned.
 */
const INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const API_REVISION = '2026-05-20';

async function main(): Promise<void> {
  if (process.env.IMGGEN_PILOT_AI_KEYS_WRAPPED !== '1') throw new Error('Start the paid outline call through the key wrapper.');
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
  const body = Buffer.concat(chunks).toString('utf8');
  JSON.parse(body);
  const key = (process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY ?? '').trim();
  if (!key) { process.stdout.write(JSON.stringify({ httpStatus: 0, body: null, error: 'missing-key' }) + '\n'); return; }
  await sayRequestLeaves();
  const response = await fetch(INTERACTIONS_URL, {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json', 'Api-Revision': API_REVISION },
    redirect: 'error', signal: AbortSignal.timeout(150_000), body,
  });
  const text = await response.text();
  let parsed: unknown = null;
  try { parsed = JSON.parse(text) as unknown; } catch { parsed = null; }
  process.stdout.write(JSON.stringify({ httpStatus: response.status, body: parsed }) + '\n');
}

main().catch(() => { process.stderr.write('Paid outline call failed.\n'); process.exitCode = 2; });
