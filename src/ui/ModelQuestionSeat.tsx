import { Suspense } from 'react';

import { useModelQuestion } from '@/lib/shell/modelQuestion';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';

const ModelQuestionCard = retryableSurface(async () => ({
  default: (await import('./ModelQuestionCard')).ModelQuestionCard,
}), 'Download question', 'corner', false);

/** Shows the question before a small model's download over the photo. Nothing of it loads before the first question. */
export function ModelQuestionSeat() {
  const question = useModelQuestion();
  return question ? <Suspense fallback={null}><ModelQuestionCard {...question} /></Suspense> : null;
}
