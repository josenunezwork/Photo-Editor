import { Suspense } from 'react';

import { closeConvertPhotos, useConvertPhotos } from '@/ui/dialogs/convertPhotosState';

import { ConvertPhotosDialog } from './lazyMenuBarDialogs';

/** One window for the File menu, Start's row and a drop on Start; its code loads when it opens. */
export function ConvertPhotosMount() {
  const open = useConvertPhotos();
  return open ? <Suspense fallback={null}><ConvertPhotosDialog dropped={open.dropped} onClose={closeConvertPhotos} /></Suspense> : null;
}
