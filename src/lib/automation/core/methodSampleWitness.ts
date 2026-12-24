import { sha256Bytes } from './digest';
import { readExactDataRecord } from './exactData';

/** Names one photo's exact pixels. Apart from `methodSampleProof.ts`, so a worker that only needs this does not load the Method runner. */
export interface MethodSampleWitness {
  readonly id: string;
  readonly sourceIdentity: string;
  readonly revision: string;
  readonly originalByteDigest: string;
  readonly pixelDigest: string;
  readonly width: number;
  readonly height: number;
  readonly decoder: string;
  readonly orientation: number;
  readonly profile: 'srgb';
  readonly originalProfile: string | null;
}

/** The fields of a decoded photo that its witness records. */
export interface WitnessedSource {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly identity: string;
  readonly revision: string;
  readonly decoder: string;
  readonly orientation: number;
  readonly profile: 'srgb';
  readonly originalProfile?: string;
  readonly originalByteDigest?: string;
}

const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 256;
const opaqueId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

export function parseMethodSampleWitness(value: unknown): MethodSampleWitness | null {
  const v = readExactDataRecord(value, { required: ['id', 'sourceIdentity', 'revision', 'originalByteDigest', 'pixelDigest', 'width', 'height', 'decoder', 'orientation', 'profile', 'originalProfile'] });
  return v && opaqueId(v.id) && opaqueId(v.sourceIdentity) && text(v.revision) && hash(v.originalByteDigest) && hash(v.pixelDigest)
    && positive(v.width) && positive(v.height) && v.width * v.height <= 268435456 && text(v.decoder)
    && positive(v.orientation) && v.orientation <= 8 && v.profile === 'srgb' && (v.originalProfile === null || text(v.originalProfile))
    ? { id: v.id, sourceIdentity: v.sourceIdentity, revision: v.revision, originalByteDigest: v.originalByteDigest, pixelDigest: v.pixelDigest,
      width: v.width, height: v.height, decoder: v.decoder, orientation: v.orientation, profile: v.profile, originalProfile: v.originalProfile } : null;
}
export async function methodSampleWitness(id: string, source: WitnessedSource): Promise<MethodSampleWitness | null> {
  return parseMethodSampleWitness({ id, sourceIdentity: source.identity, revision: source.revision, originalByteDigest: source.originalByteDigest,
    pixelDigest: await sha256Bytes(source.rgba), width: source.width, height: source.height, decoder: source.decoder,
    orientation: source.orientation, profile: source.profile, originalProfile: source.originalProfile ?? null });
}
