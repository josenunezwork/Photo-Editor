import { useEffect, useState } from 'react';

/** Blob identity prevents a replaced preview from using its predecessor's object URL. */
export function CollectionBlobImage({ blob, alt }: Readonly<{ blob: Blob; alt: string }>) {
  const [resource, setResource] = useState<Readonly<{ blob: Blob; url: string }> | null>(null);
  useEffect(() => { const url = URL.createObjectURL(blob); setResource({ blob, url }); return () => URL.revokeObjectURL(url); }, [blob]);
  return resource?.blob === blob ? <img src={resource.url} alt={alt} className="max-h-[60vh] w-full rounded border border-border object-contain" /> : null;
}
