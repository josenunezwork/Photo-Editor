import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { parseGeneralImageCollectionParentRequest } from '@/lib/automation/generalImage/collection/collectionReceiptProtocol';
import { checkGeneralImageCollectionReferenceRegistration, parseGeneralImageCollectionReferencePolicy } from '@/lib/automation/generalImage/collection/collectionReferenceProtocol';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, GENERAL_IMAGE_COLLECTION_REFERENCE_NAME, GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, type GeneralImageCollectionReferencePolicy, type GeneralImageCollectionReferenceRegistrationReceipt, type GeneralImageCollectionReferenceRegistrationRequest } from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import { GENERAL_IMAGE_COLLECTION_LIMITS, GENERAL_IMAGE_COLLECTION_SOURCE_NAME, type GeneralImageCollectionParentRequest } from '@/lib/automation/generalImage/collection/collectionTypes';
import { createGeneralImagePreview, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_MAX_WIRE_BYTES, parseGeneralImageAsset, parseGeneralImageAssets } from '@/lib/automation/generalImage/protocol';
import type { GeneralImageAsset, GeneralImagePreview } from '@/lib/automation/generalImage/types';

export interface CollectionReferenceRegistryOptions {
  readonly parent: GeneralImageCollectionParentRequest;
  readonly referencePolicy: GeneralImageCollectionReferencePolicy;
  readonly referenceSetDigest: string;
  /** The broker checks its admitted parent, execution epoch, Stop and deadline. */
  readonly isCurrent: (parent: GeneralImageCollectionParentRequest) => boolean;
}
export interface CollectionReferenceInputs {
  readonly referenceSetDigest: string;
  readonly asset: GeneralImageAsset;
  readonly preview: GeneralImagePreview;
  readonly assets: readonly [GeneralImageAsset, GeneralImageAsset];
}
interface Entry {
  readonly receipt: GeneralImageCollectionReferenceRegistrationReceipt;
  readonly asset: GeneralImageAsset;
  readonly preview: GeneralImagePreview;
}
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
/**
 * One private fixed reference per admitted parent epoch. A registration attempt
 * is consumed before asynchronous verification, including a refused attempt.
 * Only this instance's original receipt can read inputs; serialized receipts
 * remain inert. The broker owns admission, cancellation and child dispatch.
 * See `.codex/gia-collection-shared-reference.md`.
 */
export class CollectionReferenceRegistry {
  readonly #parent: GeneralImageCollectionParentRequest;
  readonly #policy: GeneralImageCollectionReferencePolicy;
  readonly #digest: string;
  readonly #isCurrent: CollectionReferenceRegistryOptions['isCurrent'];
  #attempted = false;
  #closed = false;
  #entry: Entry | null = null;

  constructor(options: CollectionReferenceRegistryOptions) {
    const parsedParent = parseGeneralImageCollectionParentRequest(options.parent);
    const parent = parsedParent ? Object.freeze(parsedParent) : null;
    const policy = parseGeneralImageCollectionReferencePolicy(options.referencePolicy);
    if (!parent || !policy || !hash(options.referenceSetDigest) || typeof options.isCurrent !== 'function') throw new Error('Invalid collection reference registry binding.');
    this.#parent = parent;
    this.#policy = policy;
    this.#digest = options.referenceSetDigest;
    this.#isCurrent = options.isCurrent;
  }

  #current(signal?: AbortSignal): boolean {
    if (this.#closed || signal?.aborted) return false;
    let current = false;
    try { current = this.#isCurrent(this.#parent); } catch { current = false; }
    if (!current) this.close();
    return current;
  }

  /** Stop and epoch closure permanently discard retained inputs and issuance. */
  close(): void { this.#closed = true; this.#entry = null; }

  isCurrent(receipt: GeneralImageCollectionReferenceRegistrationReceipt): boolean {
    return this.#entry !== null && this.#entry.receipt === receipt && this.#current();
  }

  async register(request: GeneralImageCollectionReferenceRegistrationRequest, signal: AbortSignal): Promise<GeneralImageCollectionReferenceRegistrationReceipt | null> {
    if (!this.#current(signal) || this.#attempted) return null;
    this.#attempted = true;
    let checked: Awaited<ReturnType<typeof checkGeneralImageCollectionReferenceRegistration>> = null;
    let thumbnail: Uint8Array | null = null;
    try {
      checked = await checkGeneralImageCollectionReferenceRegistration(request, this.#parent, this.#policy);
      if (!checked || checked.request.referenceSetDigest !== this.#digest || !this.#current(signal)) return null;
      const pixels = encodeGeneralImagePixels(checked.pixels.width, checked.pixels.height, checked.pixels.data);
      if (!pixels) return null;
      const asset: GeneralImageAsset = Object.freeze({ ...pixels, id: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, name: GENERAL_IMAGE_COLLECTION_REFERENCE_NAME, role: 'reference' });
      const scale = Math.min(1, 256 / Math.max(asset.width, asset.height));
      const width = Math.max(1, Math.round(asset.width * scale));
      const height = Math.max(1, Math.round(asset.height * scale));
      thumbnail = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
        const offset = (Math.min(asset.height - 1, Math.floor(y / scale)) * asset.width + Math.min(asset.width - 1, Math.floor(x / scale))) * 4;
        thumbnail.set(checked.pixels.data.subarray(offset, offset + 4), (y * width + x) * 4);
      }
      const thumbnailPixels = encodeGeneralImagePixels(width, height, thumbnail);
      if (!thumbnailPixels) return null;
      const preview = Object.freeze(await createGeneralImagePreview(thumbnailPixels, GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, 'reference'));
      if (!this.#current(signal)) return null;
      const receipt: GeneralImageCollectionReferenceRegistrationReceipt = Object.freeze({ ...this.#parent, schema: GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, referenceSetDigest: this.#digest, registrationId: `reference_${randomBytes(16).toString('hex')}` });
      this.#entry = { receipt, asset, preview };
      return receipt;
    } catch { return null; }
    finally {
      checked?.png.fill(0);
      checked?.pixels.data.fill(0);
      thumbnail?.fill(0);
    }
  }

  /** Each isolated child receives immutable encoded inputs, never shared pixel arrays. */
  read(receipt: GeneralImageCollectionReferenceRegistrationReceipt, source: GeneralImageAsset, signal?: AbortSignal): CollectionReferenceInputs | null {
    if (!this.isCurrent(receipt) || !this.#current(signal)) return null;
    const entry = this.#entry;
    const checkedSource = parseGeneralImageAsset(source);
    if (!entry || !checkedSource || checkedSource.id !== 'source' || checkedSource.role !== 'source' || checkedSource.name !== GENERAL_IMAGE_COLLECTION_SOURCE_NAME || checkedSource.width * checkedSource.height > GENERAL_IMAGE_COLLECTION_LIMITS.pixelsPerMember) return null;
    const asset = Object.freeze({ ...entry.asset });
    const assets = parseGeneralImageAssets([checkedSource, asset]);
    if (!assets || assets.length !== 2 || Buffer.byteLength(JSON.stringify({ assets }), 'utf8') > GENERAL_IMAGE_MAX_WIRE_BYTES) return null;
    const pair: readonly [GeneralImageAsset, GeneralImageAsset] = Object.freeze([Object.freeze({ ...checkedSource }), asset] as const);
    return this.#current(signal) ? Object.freeze({ referenceSetDigest: this.#digest, asset, preview: entry.preview, assets: pair }) : null;
  }
}
