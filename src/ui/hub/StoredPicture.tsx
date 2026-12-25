import type { ReactNode, SyntheticEvent } from 'react';

import { useLibraryThumbnail } from '@/ui/projects/useLibraryThumbnailSource';

/** A project photo's stored thumbnail. Loaded after Start: the thumbnail reader brings the project code with it. */
export function StoredPicture({ reference, className, onLoad, none }: {
  reference: string;
  className: string;
  onLoad?: (event: SyntheticEvent<HTMLImageElement>) => void;
  none: ReactNode;
}) {
  const { source, pending } = useLibraryThumbnail(reference);
  if (source) return <img alt="" className={className} draggable={false} onLoad={onLoad} src={source} />;
  return pending ? null : none;
}
