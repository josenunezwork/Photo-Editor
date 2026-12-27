import type { ComponentProps } from 'react';

import { ofSizes } from '@/lib/export/quickPresets';
import { useSizeNews } from '@/lib/shell/anotherSizeState';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { ExportAllSizesButton } from '@/ui/canvas/another-size-lazy/ExportAllSizesButton';

import { ExportOpenPhotosButton } from './ExportOpenPhotosButton';
import { rememberExportRun } from './lastExportFiles';

/** The seat beside Export: Export All Sizes when other sizes of this picture are open, else Export All N Photos. */
export function ExportAllSizes(props: Omit<ComponentProps<typeof ExportAllSizesButton>, 'remember'>) {
  const Button = ofSizes.exports?.Button as typeof ExportAllSizesButton | undefined;
  const openSizeCount = useSizeNews((state) => state.open.length);
  const document = useEditorStore((state) => state.document);
  const family = document?.sizeLink?.family;
  const hasOtherSize = useDocumentTabsStore((state) => {
    if (!family) return false;
    let count = 0;
    for (const tab of state.tabs) {
      const doc = tab.id === state.activeTabId ? document : tab.session?.document;
      if (doc?.sizeLink?.family === family) count += 1;
      if (count >= 2) return true;
    }
    return false;
  });
  if (hasOtherSize) return Button && openSizeCount >= 2 ? <Button {...props} remember={rememberExportRun} /> : null;
  return <ExportOpenPhotosButton {...props} />;
}
