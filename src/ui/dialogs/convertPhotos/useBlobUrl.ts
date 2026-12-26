import { useEffect, useState } from 'react';

/** An address a picture can be drawn from, for as long as it is on screen. */
export function useBlobUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const address = blob && URL.createObjectURL(blob);
    setUrl(address);
    return () => { if (address) URL.revokeObjectURL(address); };
  }, [blob]);
  return url;
}
