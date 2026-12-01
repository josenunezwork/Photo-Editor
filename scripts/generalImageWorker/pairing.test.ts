import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { expect, it } from 'vitest';
import { createEnginePairing, ENGINE_PAIRING_CAPACITY, ENGINE_PAIRING_IDLE_TTL_MS } from './pairing';

function fixture() {
  let now = 0;
  const proof = 'Bearer ' + 'a'.repeat(64);
  const pairing = createEnginePairing(authorization => authorization === proof, () => now);
  async function request(url: string, challenge?: string, authorization?: string) {
    let status = 0, value: Record<string, string> = {};
    const input = Object.assign(Readable.from(challenge ? [JSON.stringify({ challenge })] : []), { url, method: challenge ? 'POST' : 'GET', headers: { authorization, 'content-type': 'application/json' } });
    const response = { writeHead: (code: number) => { status = code; }, end: (body: string) => { value = JSON.parse(body) as Record<string, string>; } };
    await pairing.handle(input as unknown as IncomingMessage, response as unknown as ServerResponse, 'http://localhost:36700');
    return { status, value };
  }
  const discover = async () => (await request('/v1/discover')).value.challenge!;
  const connect = async () => request('/v1/connect', await discover(), proof);
  return { pairing, request, discover, connect, proof, advance: (ms: number) => { now += ms; } };
}

it('requires service proof and rejects a paired session as proof for minting another', async () => {
  const f = fixture();
  const challenge = await f.discover();
  const denied = { status: 403, value: { code: 'pairing-proof-required' } };
  expect(await f.request('/v1/connect', challenge)).toEqual(denied);
  expect(await f.request('/v1/connect', challenge, 'Bearer ' + 'b'.repeat(64))).toEqual(denied);
  const paired = await f.request('/v1/connect', challenge, f.proof);
  expect(paired.status).toBe(200);
  const session = `Bearer ${paired.value.token}`;
  expect(f.pairing.authorizes(session)).toBe(true);
  expect(await f.request('/v1/connect', await f.discover(), session)).toEqual(denied);
  expect((await f.request('/v1/connect', challenge, f.proof)).status).toBe(403);
});

it('expires idle sessions and refreshes their idle age on use', async () => {
  const f = fixture(), first = (await f.connect()).value.token!;
  f.advance(ENGINE_PAIRING_IDLE_TTL_MS - 1);
  expect(f.pairing.authorizes(`Bearer ${first}`)).toBe(true);
  f.advance(ENGINE_PAIRING_IDLE_TTL_MS - 1);
  expect(f.pairing.authorizes(`Bearer ${first}`)).toBe(true);
  f.advance(ENGINE_PAIRING_IDLE_TTL_MS);
  expect(f.pairing.authorizes(`Bearer ${first}`)).toBe(false);
});
it('pairs a 33rd browser by evicting the oldest idle session, preserving in-flight work', async () => {
  const f = fixture(), tokens: string[] = [];
  for (let i = 0; i < ENGINE_PAIRING_CAPACITY; i++) { tokens.push((await f.connect()).value.token!); f.advance(1); }
  const release = f.pairing.hold(`Bearer ${tokens[0]}`);
  expect((await f.connect()).status).toBe(200);
  expect(f.pairing.authorizes(`Bearer ${tokens[0]}`)).toBe(true);
  expect(f.pairing.authorizes(`Bearer ${tokens[1]}`)).toBe(false);
  f.advance(ENGINE_PAIRING_IDLE_TTL_MS);
  expect(f.pairing.authorizes(`Bearer ${tokens[0]}`)).toBe(true);
  release(); f.advance(ENGINE_PAIRING_IDLE_TTL_MS);
  expect(f.pairing.authorizes(`Bearer ${tokens[0]}`)).toBe(false);
});
it('names true capacity exhaustion and admits a new pairing after work settles', async () => {
  const f = fixture(), releases: Array<() => void> = [];
  for (let i = 0; i < ENGINE_PAIRING_CAPACITY; i++) releases.push(f.pairing.hold(`Bearer ${(await f.connect()).value.token!}`));
  expect(await f.connect()).toEqual({ status: 409, value: { code: 'pairing-capacity' } });
  releases[0]!();
  expect((await f.connect()).status).toBe(200);
});

it('protects a live task between HTTP requests until the task retires', async () => {
  const f = fixture(), token = (await f.connect()).value.token!;
  let active = true;
  f.pairing.protect(`Bearer ${token}`, 'task', () => active);
  f.advance(ENGINE_PAIRING_IDLE_TTL_MS);
  for (let i = 0; i < ENGINE_PAIRING_CAPACITY; i++) await f.connect();
  expect(f.pairing.authorizes(`Bearer ${token}`)).toBe(true);
  active = false; f.advance(ENGINE_PAIRING_IDLE_TTL_MS);
  expect(f.pairing.authorizes(`Bearer ${token}`)).toBe(false);
});
