import { formatBytes } from '@/lib/document/documentStats';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { countNoun } from '@/lib/shell/copyFormat';
import { clockTimeText } from '@/lib/shell/timeFormat';
export const CREATIVE_PARTNER_SHARING_COPY = Object.freeze({
  title: 'Review Model Sharing', send: 'Send Reviewed Request', cancel: 'Cancel', sending: 'Sending reviewed request…',
  detail: 'The model can prepare and check editable drafts within this agreement. Keep applies a draft.',
  images: 'Selected Images', text: 'Selected Text', operations: 'Supported Treatments',
  derived: 'Includes previews of drafts developed from these photos for model checking and revision.',
  noDerived: 'Draft previews are not included in this agreement.',
  limits: 'Up to 6 requests, 3 model draft attempts, 1 automatic revision and 120 seconds of active work. This agreement expires 30 minutes after you send it.',
  retainedLimits: 'The remaining limits and original expiry stay in effect. This review does not renew them.',
  expiry: (expiresAt: number) => `Agreement expires ${clockTimeText(expiresAt, { seconds: true })}.`,
  accounting: 'Failed requests and model draft attempts count toward these limits. Changing involvement or keeping a draft does not renew them.',
  cost: 'Request counts do not specify a price. Your provider may charge for these requests.',
  stale: 'This sharing review can no longer be approved. Cancel to close it.', unavailable: 'This model route is unavailable. Your local draft remains available.',
  sources: (count: number) => `${count} selected ${count === 1 ? 'photo' : 'photos'}`,
  recipient: (provider: string, model: string) => `${provider === 'openai' ? 'OpenAI' : 'Gemini'} · ${model}`,
  imageLimits: (edge: number, bytes: number) => `Each shared image is at most ${edge} pixels per edge and ${formatBytes(bytes)}.`,
  image: (width: number, height: number, bytes: number) => `${width} × ${height} · ${formatBytes(bytes)}`,
  remaining: (requests: number, attempts: number) =>
    `${countNoun(requests, 'request')} and ${countNoun(attempts, 'model draft attempt')} remain in this agreement.`,
  context: 'Selected project context is included only through the text shown here.',
});
export const CREATIVE_PARTNER_OPERATION_COPY: Readonly<Record<CreativeAssignmentOperationValueV1['kind'], string>> = Object.freeze({
  exposure: 'Exposure', curves: 'Curves', temperature: 'Temperature and Tint', 'brightness-contrast': 'Brightness and Contrast', vibrance: 'Vibrance and Saturation',
  clarity: 'Clarity', 'gaussian-blur': 'Gaussian Blur', sharpen: 'Sharpen',
  'color-range': 'Named Colour Ranges', recolor: 'Recolour', 'split-tone': 'Split Toning',
  'shadows-highlights': 'Shadows and Highlights',
  vignette: 'Vignette', 'film-grain': 'Film Grain', sepia: 'Sepia', glow: 'Glow', invert: 'Invert',
  crop: 'Crop', straighten: 'Straighten', denoise: 'Reduce Noise',
  'frame-subject': 'Frame Subject', 'floor-shadow': 'Floor Shadow',
  'color-fill': 'Background Fill',
  'mark-removal': 'Mark Removal',
  pixelate: 'Pixelize',
  'layer-from-area': 'New Layer from Area',
});
