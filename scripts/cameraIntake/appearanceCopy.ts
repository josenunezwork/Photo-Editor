import { countNoun, dimensionText } from '@/lib/shell/copyFormat';

export const APPEARANCE_COPY = {
  title: 'Review Photo Appearance',
  scope: 'Opaque JPEG-only capture of the pinned Chromium orientation-correct displayed SDR sRGB appearance at native dimensions. No crop, resize, resampling or enhancement. The original-decoded display capture and candidate use the same captured pixels; the candidate is canonically encoded as metadata-free PNG. This is not source-byte exact managed conversion and does not guarantee a hardware display match.',
  review: 'Inspect each pair and open the native-size files before deciding. Images below fit the window only for presentation. Candidates are not published. Approval is unchecked by default. Save your explicit decisions, then provide that file to appearance-publish.',
  source: 'Original-decoded display capture',
  candidate: 'Proposed PNG',
  approve: 'Approve this exact appearance',
  save: 'Save Appearance Decisions',
  held: 'Held: no capture or candidate was created.',
  incomplete: 'Preparation is incomplete until COMPLETE.json exists and verification passes. Preparation does not authorize publication.',
  noCandidates: 'no-appearance-candidates',
  counts: (candidates: number, held: number, newly: number) => `${countNoun(candidates, 'candidate')}; ${countNoun(held, 'held source')}; ${countNoun(newly, 'source')} previously blocked by the existing strict consumer.`,
  dimensions: (width: number, height: number, orientation: number) => `Native dimensions: ${dimensionText(width, height)}. Source orientation: ${orientation}.`,
  native: 'Native size',
  candidateHash: 'Candidate SHA-256',
} as const;
