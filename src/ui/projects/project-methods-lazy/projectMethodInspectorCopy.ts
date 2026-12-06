import { projectMethodReasonText } from './projectMethodsCopy';

export const PROJECT_METHOD_INSPECTOR_COPY = {
  inspect: 'Inspect',
  title: (title: string) => `Inspect ${title}`,
  close: 'Close inspector',
  fit: 'Fit',
  actual: '100%',
  before: 'Before',
  after: 'After',
  previous: 'Previous',
  next: 'Next',
  hold: 'Hold',
  held: 'Held',
  keep: 'Keep',
  guides: 'Guides',
  autoAdvance: 'Auto-advance',
  loading: 'Loading full-size result…',
  unavailable: 'Native view unavailable right now',
  draft: 'Draft preview',
  help: 'Drag or use the arrow keys to move around the photo. Each photo opens centred on the product. J and K page through photos, F switches Fit and 100%, B switches Before and After, H toggles Hold, G shows the Look’s margin and baseline, A moves on after each Hold, and Enter keeps the photo and moves on. Nothing is changed until you Keep it.',
  viewport: 'Photo inspection area',
  failed: (reasons: readonly string[]) => `Full-size check failed: ${projectMethodReasonText(reasons)}`,
} as const;
