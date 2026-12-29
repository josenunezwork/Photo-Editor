import { useEffect, useMemo, useState } from 'react';

import { readLinkedFile, type AnyLinkedSource } from '@/lib/library/linkedSource';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { INFO_COPY as COPY } from './infoCopy';
import { InfoSheet } from './InfoSheet';
import { photoInfoFileSource, photoInfoSections, photoPrivacyLine, type LinkedFileFacts } from './photoInfoModel';

async function readFacts(source: AnyLinkedSource): Promise<LinkedFileFacts> {
  try {
    // Never asks: a facts sheet is not a reason to raise the browser's file prompt.
    const read = await readLinkedFile(source, { mustBe: 'whatever-is-there', prompt: false });
    if (read.ok) return { state: 'ready', type: read.file.type, byteSize: read.file.size, modified: read.file.lastModified };
    if (read.reason === 'missing') return { state: 'missing' };
    return { state: read.reason === 'denied' || read.reason === 'no-access' ? 'no-access' : 'unavailable' };
  } catch {
    return { state: 'unavailable' };
  }
}

export function PhotoInfoDialog({ photo, status = null, returnFocusFallback, onClose }: {
  photo: LibraryDocumentRef;
  /** The photo's look state in the project's own word, when the opener shows one. */
  status?: string | null;
  returnFocusFallback?: () => HTMLElement | null;
  onClose: () => void;
}) {
  const source = useMemo(() => photoInfoFileSource(photo), [photo]);
  const [read, setRead] = useState<{ source: AnyLinkedSource; facts: LinkedFileFacts } | null>(null);
  useEffect(() => {
    if (!source) return;
    let active = true;
    void readFacts(source).then(facts => { if (active) setRead({ source, facts }); });
    return () => { active = false; };
  }, [source]);
  const facts: LinkedFileFacts | null = !source ? null : read?.source === source ? read.facts : { state: 'reading' };

  return <InfoSheet closeKey="i" onClose={onClose} privacy={photoPrivacyLine(photo)} returnFocusFallback={returnFocusFallback}
    sections={photoInfoSections(photo, facts, status)} subtitle={photo.title} title={COPY.photo} />;
}
