import { sha256Blob } from '@/lib/automation/core/digest';

export interface FileInTheWay {
  readonly existing: Blob;
  /** SHA-256 of what the app wrote there before, or of a file the person saw by name and agreed to replace. */
  readonly marks: ReadonlySet<string>;
  /** Whether a project or an open photo uses the file as its original. */
  readonly isOriginal: () => Promise<boolean>;
}

/**
 * The one rule for every way out that can write over a file: only one the app can prove it wrote there itself and
 * nobody changed since. What has no mark, cannot be read or cannot be compared is somebody's file and stays.
 */
export async function mayReplaceFile({ existing, marks, isOriginal }: FileInTheWay): Promise<boolean> {
  if (marks.size === 0) return false;
  try {
    return marks.has(await sha256Blob(existing)) && !await isOriginal();
  } catch {
    return false;
  }
}
