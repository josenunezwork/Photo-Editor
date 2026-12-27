import { formatQrPayload } from '@/lib/codes/barcodes';
import { buildCode } from '@/lib/codes/codeVector';
import type { Document } from '@/model/Document';
import { codeLayerName, type QrContentType, type VectorCodeSpec } from '@/model/VectorCode';
import { useEditorStore } from '@/state/editorStore';

import { QR_FIELDS } from './codeCopy';
import { startPlace } from './codePlace';
import { readCodeProblem } from './useCodeCheck';

export interface AddCodeValues {
  readonly holds: QrContentType;
  readonly content: string;
  readonly width: number;
  readonly foreground: string;
  readonly background: string;
}

/** A person types a link and sees it; a program's has to be one that a phone opens as a web page, with nothing in it that hides where it leads. */
function isWebLink(typed: string): boolean {
  if (/[\s\p{Cf}]/u.test(typed)) return false;
  try {
    const { password, protocol, username } = new URL(formatQrPayload('url', { url: typed }));
    return /^https?:$/u.test(protocol) && !username && !password;
  } catch { return false; }
}

const WRONG: Readonly<Partial<Record<QrContentType, (typed: string) => string | null>>> = {
  url: (typed) => (isWebLink(typed) ? null : 'This is no web address: give one like https://example.com, without a name or password in it, or set holds to "text".'),
  email: (typed) => (/^[^\s@?&]+@[^\s@?&]+$/u.test(typed) ? null : 'This is no email address: give one like hello@example.com, or set holds to "text".'),
  phone: (typed) => (/^\+?[\d ().*#-]*\d[\d ().*#-]*$/u.test(typed) ? null : 'This is no phone number: give digits, like +1 555 010 9900, or set holds to "text".'),
};

/** Layer ▸ Add QR Code with its values given: in the first free corner, checked as the window checks it. Returns why not, or null. */
export function addCode(document: Document, { background, content, foreground, holds, width }: AddCodeValues): string | null {
  const typed = content.trim(), wrong = WRONG[holds]?.(typed);
  if (wrong) return wrong;
  const spec: VectorCodeSpec = {
    kind: 'qr', qrType: holds, fields: { [QR_FIELDS[holds][0]!.name]: typed }, foreground, background, backgroundEnabled: true, dotStyle: 'square', eyeStyle: 'square',
  };
  const place = startPlace(document, width, 1), code = buildCode(spec, place);
  if (place.w < width) return `The code does not fit this photo: give a width of ${place.w.toString()} or less.`;
  if (!code) return 'This is too long for a QR code: give a shorter content.';
  const problem = readCodeProblem(code, spec, place, null, document, null);
  if (problem) {
    const wider = problem.fix?.width;
    return `${problem.message} ${wider ? `Give a width of ${Math.ceil(wider).toString()} or more.` : 'Give a dark foreground and a light background, a larger width or a shorter content.'}`;
  }
  useEditorStore.getState().addVectorLayer(code.content, '', 'Add QR code', codeLayerName(spec));
  return null;
}
