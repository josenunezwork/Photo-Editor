/** What a capture may still do, asked between its steps. Until its last pixel is read the photo must stay as it is; after that it only has to be wanted. */
export interface RecoveryCaptureTurn {
  readonly goesOn: () => boolean;
  /** After the check that follows a read, never before it: a photo changed during its last read is not one moment. */
  readonly noteRead: (count?: number) => void;
  /** The capture needs the renderer no more. */
  readonly release: () => void;
}

export function createRecoveryCaptureTurn({ reads, isCurrent, isStillWanted, onPixelsRead }: {
  reads: number;
  isCurrent?: () => boolean;
  isStillWanted?: () => boolean;
  onPixelsRead?: () => void;
}): RecoveryCaptureTurn {
  let left = reads;
  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    onPixelsRead?.();
  };
  const noteRead = (count = 1): void => {
    left -= count;
    if (left <= 0) release();
  };
  noteRead(0);
  return { goesOn: () => (left > 0 ? isCurrent : isStillWanted)?.() ?? true, noteRead, release };
}
