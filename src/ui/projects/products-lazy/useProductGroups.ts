import { useEffect, useMemo, useState } from 'react';
import type { LibraryDocumentRef, LibraryProductDetails } from '@/lib/library/types';
import type { ProductGroup } from '@/lib/library/products-lazy/productSheet';
import { groupProductFamilies } from '@/ui/projects/families-lazy/productFamilies';
import { cachedProductShape, scanProjectFamilyShapes } from '@/ui/projects/families-lazy/projectFamilyScan';
import type { ScannedProductShape } from '@/ui/projects/families-lazy/productFamilyShapes';

type Shapes = ReadonlyMap<string, ScannedProductShape>;

function cachedShapes(documents: readonly LibraryDocumentRef[]): { shapes: Shapes; complete: boolean } {
  const shapes = new Map<string, ScannedProductShape>();
  for (const photo of documents) {
    const shape = cachedProductShape(photo.thumbnail);
    if (shape !== undefined) shapes.set(photo.id, shape);
  }
  return { shapes, complete: shapes.size === documents.length };
}

/**
 * The groups By Product shows, from the same names, shapes and listed products. Until every photo is measured the groups can still
 * change, so `progress` is set and the page holds edits.
 */
export function useProductGroups(documents: readonly LibraryDocumentRef[], products: readonly LibraryProductDetails[]) {
  // Edits that leave the pictures alone, such as a shot or a name, need no new look at them.
  const pictures = documents.map(photo => `${photo.id}|${photo.thumbnail ?? ''}`).join('\n');
  const [scan, setScan] = useState<{ pictures: string; done: number; finished: boolean }>({ pictures: '', done: 0, finished: false });
  useEffect(() => {
    if (cachedShapes(documents).complete) return;
    const abort = new AbortController();
    const current = (done: number, finished: boolean) => { if (!abort.signal.aborted) setScan({ pictures, done, finished }); };
    current(0, false);
    scanProjectFamilyShapes(documents, abort.signal, (_shapes, done) => current(done, false))
      .then(() => current(documents.length, true), () => current(documents.length, true));
    return () => abort.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `pictures` is the part of `documents` the scan reads.
  }, [pictures]);
  const settled = useMemo(() => {
    const { shapes, complete } = cachedShapes(documents);
    return { shapes, ready: complete || (scan.pictures === pictures && scan.finished) };
  }, [documents, pictures, scan.finished, scan.pictures]);
  const groups = useMemo((): readonly ProductGroup[] => groupProductFamilies(documents, settled.ready ? settled.shapes : undefined, documents, products).families, [documents, products, settled]);
  return { groups, shapes: settled.shapes, progress: settled.ready ? null : { done: scan.pictures === pictures ? scan.done : 0, total: documents.length } };
}
