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
  loading: 'Loading full-size result…',
  unavailable: 'Native view unavailable right now',
  draft: 'Draft preview',
  help: 'Drag or use the arrow keys to move around the photo. J and K page through photos, F switches Fit and 100%, B switches Before and After. Nothing is changed until you Keep it in Review.',
  viewport: 'Photo inspection area',
  failed: (reasons: readonly string[]) => `Full-size check failed: ${projectMethodReasonText(reasons)}`,
} as const;
