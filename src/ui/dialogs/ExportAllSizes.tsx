import type { ComponentProps } from 'react';

import { ofSizes } from '@/lib/export/quickPresets';
import type { ExportAllSizesButton } from '@/ui/canvas/another-size-lazy/ExportAllSizesButton';

import { rememberExportRun } from './lastExportFiles';

/** The seat beside Export. Its button loads with the sizes of a picture. */
export function ExportAllSizes(props: Omit<ComponentProps<typeof ExportAllSizesButton>, 'remember'>) {
  const Button = ofSizes.exports?.Button as typeof ExportAllSizesButton | undefined;
  return Button ? <Button {...props} remember={rememberExportRun} /> : null;
}
