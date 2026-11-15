import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

/** Origin checks precede this handshake; a nonce is not authority to run an image task. */
export function createEnginePairing() {
  const challenges = new Map<string, number>();
  const credentials = new Set<string>();
  return {
    authorizes(authorization: string): boolean {
      const supplied = Buffer.from(authorization);
      return [...credentials].some(token => {
        const expected = Buffer.from(`Bearer ${token}`);
        return supplied.length === expected.length && timingSafeEqual(supplied, expected);
      });
    },
    async handle(request: IncomingMessage, response: ServerResponse, origin: string): Promise<boolean> {
      if (request.url !== '/v1/discover' && request.url !== '/v1/connect') return false;
      const reply = (status: number, value: unknown) => {
        response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': origin, Vary: 'Origin' });
        response.end(JSON.stringify(value));
      };
      for (const [nonce, expires] of challenges) if (expires <= Date.now()) challenges.delete(nonce);
      if (request.url === '/v1/discover' && request.method === 'GET') {
        if (challenges.size >= 8) challenges.delete(challenges.keys().next().value!);
        const challenge = randomBytes(32).toString('hex');
        challenges.set(challenge, Date.now() + 30_000);
        reply(200, { version: 'engine-connect-v1', challenge });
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
        if (typeof challenge === 'string' && (challenges.get(challenge) ?? 0) > Date.now() && credentials.size < 32) {
          challenges.delete(challenge);
          const token = randomBytes(32).toString('hex');
          credentials.add(token);
          reply(200, { version: 'engine-connect-v1', token });
          return true;
        }
      }
      reply(403, { code: 'forbidden' });
      return true;
    },
  };
}
