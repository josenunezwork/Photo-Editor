import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const ENGINE_PAIRING_IDLE_TTL_MS = 24 * 60 * 60_000;
export const ENGINE_PAIRING_CAPACITY = 32;

/** Origin checks precede this handshake; a nonce is not authority to run an image task. */
export function createEnginePairing(hasPairingProof: (authorization: string) => boolean, now: () => number = Date.now, proofRequired = true) {
  const challenges = new Map<string, number>();
  const credentials = new Map<string, { lastUsed: number; inFlight: number; tasks: Map<string, () => boolean> }>();
  const busy = (session: { inFlight: number; tasks: Map<string, () => boolean> }) => { for (const [id, active] of session.tasks) if (!active()) session.tasks.delete(id); return session.inFlight > 0 || session.tasks.size > 0; };
  const sweep = () => { for (const [token, session] of credentials) if (!busy(session) && now() - session.lastUsed >= ENGINE_PAIRING_IDLE_TTL_MS) credentials.delete(token); };
  const find = (authorization: string) => {
    sweep();
    const supplied = Buffer.from(authorization);
    return [...credentials].find(([token]) => {
      const expected = Buffer.from(`Bearer ${token}`);
      return supplied.length === expected.length && timingSafeEqual(supplied, expected);
    })?.[1];
  };
  return {
    authorizes(authorization: string): boolean {
      const session = find(authorization);
      if (session) session.lastUsed = now();
      return session !== undefined;
    },
    protect(authorization: string, taskId: string, active: () => boolean): void { find(authorization)?.tasks.set(taskId, active); },
    hold(authorization: string): () => void {
      const session = find(authorization);
      if (!session) return () => undefined;
      session.inFlight += 1; session.lastUsed = now();
      let released = false;
      return () => { if (!released) { released = true; session.inFlight -= 1; session.lastUsed = now(); } };
    },
    async handle(request: IncomingMessage, response: ServerResponse, origin: string): Promise<boolean> {
      if (request.url !== '/v1/discover' && request.url !== '/v1/connect') return false;
      const reply = (status: number, value: unknown) => {
        response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': origin, Vary: 'Origin' });
        response.end(JSON.stringify(value));
      };
      for (const [nonce, expires] of challenges) if (expires <= now()) challenges.delete(nonce);
      if (request.url === '/v1/discover' && request.method === 'GET') {
        if (challenges.size >= 8) challenges.delete(challenges.keys().next().value!);
        const challenge = randomBytes(32).toString('hex');
        challenges.set(challenge, now() + 30_000);
        reply(200, { version: 'engine-connect-v1', challenge, ...(proofRequired ? { proofRequired: true } : {}) });
        return true;
      }
      if (request.url === '/v1/connect' && request.method === 'POST' && request.headers['content-type'] === 'application/json') {
        let body = '';
        for await (const chunk of request) {
          body += String(chunk);
          if (body.length > 256) { reply(413, { code: 'invalid-request' }); return true; }
        }
        let challenge: unknown;
        try { const parsed = JSON.parse(body) as Record<string, unknown>; if (Object.keys(parsed).length === 1) challenge = parsed.challenge; } catch { /* Invalid input carries no authority. */ }
        if (typeof challenge === 'string' && (challenges.get(challenge) ?? 0) > now()) {
          if (!hasPairingProof(request.headers.authorization ?? '')) {
            reply(403, { code: 'pairing-proof-required' });
            return true;
          }
          challenges.delete(challenge);
          sweep();
          if (credentials.size >= ENGINE_PAIRING_CAPACITY) {
            const oldest = [...credentials].filter(([, session]) => !busy(session)).sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
            if (!oldest) { reply(409, { code: 'pairing-capacity' }); return true; }
            credentials.delete(oldest[0]);
          }
          const token = randomBytes(32).toString('hex');
          credentials.set(token, { lastUsed: now(), inFlight: 0, tasks: new Map() });
          reply(200, { version: 'engine-connect-v1', token });
          return true;
        }
      }
      reply(403, { code: 'forbidden' });
      return true;
    },
  };
}
