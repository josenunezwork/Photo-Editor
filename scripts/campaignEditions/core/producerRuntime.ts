import { isRecord } from '@/lib/guards';
import { sha256 } from './contract';
import { installationIdentity, nativeIdentity, type ProducerIdentity } from './renderIdentity';

interface Installation { descriptor: unknown; reason: string | null; unchanged(): Promise<void> }
interface Runtime { installation: Installation | null; signal: AbortSignal; identityMs: number }
function runtime(): Runtime | undefined {
  const value: unknown = Reflect.get(globalThis, Symbol.for('campaign-editions.fixed-loader.v1'));
  return isRecord(value) ? value as unknown as Runtime : undefined;
}
export function stopped(): void { if (runtime()?.signal.aborted) throw new Error('campaign-stopped'); }
export function producerIdentity(native: unknown, font: Buffer): { producer: ProducerIdentity | null; unavailable: string | null; identityMs: number; unchanged(): Promise<void> } {
  const current = runtime(), installation = current?.installation;
  let producer: ProducerIdentity | null = null, unavailable = installation?.reason ?? 'fixed-loader-required';
  if (installation?.descriptor) {
    try { producer = { version: 1, installation: installationIdentity(installation.descriptor), native: nativeIdentity(native), fontSha256: sha256(font) }; }
    catch { unavailable = 'incomplete-producer-identity'; }
  }
  return { producer, unavailable: producer ? null : unavailable, identityMs: current?.identityMs ?? 0,
    unchanged: async () => { stopped(); await installation?.unchanged(); } };
}
