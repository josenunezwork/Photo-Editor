import type { QrContentType, VectorCodeKind } from '@/model/VectorCode';

interface CodeField {
  readonly name: string;
  readonly label: string;
  /** Shown in the empty field, in the form it is typed in. */
  readonly example: string;
  readonly wide?: boolean;
}

/** What each kind of QR code asks for. The first field is the one it cannot do without. */
export const QR_FIELDS: Readonly<Record<QrContentType, readonly CodeField[]>> = {
  url: [{ name: 'url', label: 'Link', example: 'example.com', wide: true }],
  text: [{ name: 'text', label: 'Text', example: 'A message or a voucher code', wide: true }],
  wifi: [{ name: 'ssid', label: 'Network', example: 'Guest Wi-Fi' }, { name: 'password', label: 'Password', example: 'None' }],
  contact: [
    { name: 'name', label: 'Name', example: 'Alex Rivera', wide: true },
    { name: 'phone', label: 'Phone', example: '+1 555 010 9900' }, { name: 'email', label: 'Email', example: 'alex@example.com' },
    { name: 'org', label: 'Company', example: 'Optional' }, { name: 'url', label: 'Website', example: 'Optional' },
  ],
  email: [
    { name: 'to', label: 'To', example: 'hello@example.com' }, { name: 'subject', label: 'Subject', example: 'Optional' },
    { name: 'body', label: 'Message', example: 'Optional', wide: true },
  ],
  phone: [{ name: 'phone', label: 'Phone number', example: '+1 555 010 9900', wide: true }],
};

export const CODE_COPY = {
  add: 'Add',
  apply: 'Apply',
  background: 'Background',
  backgroundColor: 'Background color',
  barcode: 'Barcode',
  black: 'Black',
  brandLogo: 'Use Brand Logo',
  cancel: 'Cancel',
  changeLogo: 'Change Logo…',
  chooseLogo: 'Choose Logo…',
  color: 'Color',
  corners: { circle: 'Circle corners', rounded: 'Rounded corners', square: 'Square corners' },
  dots: { round: 'Round dots', square: 'Square dots' },
  editBarcode: 'Edit Barcode',
  editQr: 'Edit QR Code',
  kinds: { code128: 'Code 128', ean13: 'EAN-13', upca: 'UPC-A' },
  logo: 'Logo',
  logoFailed: 'This picture cannot be used as a logo.',
  otherColor: 'Other color',
  ownText: 'Text',
  qr: 'QR Code',
  qrKinds: { contact: 'Contact', email: 'Email', phone: 'Phone', text: 'Text', url: 'Link', wifi: 'Wi-Fi' },
  removeLogo: 'Remove logo',
  scans: 'Scans, even blurred and tilted.',
  style: 'Style',
  whatKind: 'What the code holds',
  whichCode: 'Kind of code',
  width: 'Width',
} as const;

/** What stands on the photo until something is typed. The barcode numbers are free for a shop's own use, so they name no product. */
export const CODE_EXAMPLE: Readonly<Record<VectorCodeKind, string>> = {
  code128: 'SKU-1042', ean13: '200000000001', qr: 'https://example.com', upca: '40000000001',
};

/** What to type, when what was typed so far makes no code. */
export function typeThis(kind: VectorCodeKind, holds: QrContentType, typed: boolean, hasLogo: boolean): string {
  if (kind === 'ean13') return 'Type the 12 digits. The check digit is added.';
  if (kind === 'upca') return 'Type the 11 digits. The check digit is added.';
  if (kind === 'code128') return typed ? 'Up to 80 letters, digits and signs, without accents.' : 'Type the text or number.';
  if (typed) return hasLogo ? 'Too long for a code with a logo.' : 'Too long for a QR code.';
  return { contact: 'Type a name.', email: 'Type an email address.', phone: 'Type a phone number.', text: 'Type the text.', url: 'Type a link.', wifi: 'Type the name of the network.' }[holds];
}
