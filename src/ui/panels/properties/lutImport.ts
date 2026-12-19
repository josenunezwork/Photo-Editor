import { CUBE_LUT_MAX_BYTES, CUBE_LUT_MAX_SIZE, parseCubeLut3D } from '@/lib/pixelOps/lutCube';
import { createLutAsset, type LutAsset } from '@/model/LutAsset';

const KNOWN_LUT_ERROR_PATTERNS: readonly RegExp[] = [
  /^LUT text is empty or exceeds the 2 MiB limit\.$/,
  /^LUT text contains disallowed control characters\.$/,
  /^TITLE must appear at most once before LUT samples\.$/,
  /^1D LUTs are not supported\.$/,
  /^Invalid LUT_3D_SIZE declaration\.$/,
  new RegExp(`^LUT_3D_SIZE must be between 2 and ${CUBE_LUT_MAX_SIZE}\\.$`),
  /^Invalid DOMAIN_(?:MIN|MAX) declaration\.$/,
  /^LUT declares DOMAIN_(?:MIN|MAX) more than once\.$/,
  /^Unsupported LUT directive “[^”]{1,64}”\.$/,
  /^LUT_3D_SIZE must precede LUT samples\.$/,
  /^LUT sample rows must contain exactly three values\.$/,
  /^LUT is missing LUT_3D_SIZE\.$/,
  /^DOMAIN_MIN must be lower than DOMAIN_MAX in every channel\.$/,
  /^LUT declares \d+ samples but contains \d+(?:\.\d+)?\.$/,
  /^(?:DOMAIN_MIN|DOMAIN_MAX|sample) values must be decimal numbers\.$/,
  /^(?:DOMAIN_MIN|DOMAIN_MAX|sample) values must be finite and within -16\.\.16\.$/,
];

/** Closed user-facing error for rejected local `.cube` LUT files. */
export class LocalLutImportError extends Error {
  readonly userReason: string;

  constructor(userReason: string) {
    super(userReason);
    this.name = 'LocalLutImportError';
    this.userReason = userReason;
  }
}

export function mapLocalLutImportReason(error: unknown): string | null {
  if (error instanceof LocalLutImportError) return error.userReason;
  if (!(error instanceof Error)) return null;
  const message = error.message.trim();
  if (!KNOWN_LUT_ERROR_PATTERNS.some((pattern) => pattern.test(message))) return null;
  const rangeMatch = /^(DOMAIN_MIN|DOMAIN_MAX|sample) values must be finite and within -16\.\.16\.$/.exec(message);
  if (rangeMatch) {
    const subject = rangeMatch[1] === 'sample' ? 'Sample' : rangeMatch[1];
    return `${subject} values must be numbers between -16 and 16.`;
  }
  return message.replace(/^sample /, 'Sample ');
}

/**
 * Human-gesture-only local `.cube` intake. This module deliberately owns no
 * editor state, transport, or file picker authority: its caller supplies the
 * selected File and decides whether an admitted asset can be attached.
 */
export async function importLocalLutAsset(file: File, id: string): Promise<LutAsset> {
  if (!Number.isFinite(file.size) || file.size <= 0 || file.size > CUBE_LUT_MAX_BYTES) {
    throw new LocalLutImportError('LUT text is empty or exceeds the 2 MiB limit.');
  }
  try {
    const cube = parseCubeLut3D(await file.text());
    return createLutAsset(id, cube);
  } catch (error) {
    const reason = mapLocalLutImportReason(error);
    if (reason) throw new LocalLutImportError(reason);
    throw error;
  }
}
