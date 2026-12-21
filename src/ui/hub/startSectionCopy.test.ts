import { describe, expect, it } from 'vitest';
import { EDITOR_ACTION_ERROR_COPY, SAMPLE_OPEN_FAILED } from '@/ui/canvas/editorActionErrorCopy';
import { PHOTOS_IMPORT_COPY, START_SECTION_COPY } from './startSectionCopy';

describe('drop-project copy', () => {
  it('labels the stop button with the photos added so far, in the same case as Stop All', () => {
    expect(START_SECTION_COPY.dropProjectStop).not.toMatch(/read$/);
    expect(START_SECTION_COPY.dropProjectStop).toBe('Stop and Keep Photos Added');
    expect(START_SECTION_COPY.dropProjectStopAll).toBe('Stop All');
  });

  it('gives a failed drop a next step, and a lead that a cause sentence can follow', () => {
    expect(START_SECTION_COPY.dropProjectFailed).toMatch(/\bTry\b/);
    expect(START_SECTION_COPY.dropProjectFailed.startsWith(START_SECTION_COPY.dropProjectFailedLead)).toBe(true);
    expect(START_SECTION_COPY.dropProjectFailedLead).toMatch(/\.$/);
  });

  it('says how many files could not be read and why, as plain sentences', () => {
    expect(START_SECTION_COPY.dropProjectNoneRead(3, ['unreadable'])).toBe('None of these 3 files could be read (unreadable). Your files are unchanged. Try photos in JPEG, PNG, WebP, HEIC or TIFF.');
    expect(START_SECTION_COPY.dropProjectNoneRead(1, ['unreadable'])).toBe('This file could not be read (unreadable). Your files are unchanged. Try photos in JPEG, PNG, WebP, HEIC or TIFF.');
    expect(START_SECTION_COPY.dropProjectNoneRead(2, [])).toBe('None of these 2 files could be read. Your files are unchanged. Try photos in JPEG, PNG, WebP, HEIC or TIFF.');
    expect(START_SECTION_COPY.dropProjectNoneRead(4, ['a', 'b', 'c'])).toContain('(a; b, …)');
    expect(START_SECTION_COPY.dropProjectNoneRead(4, ['a'])).not.toContain('Added 0');
  });

  it('uses → rather than › in menu paths', () => {
    expect(PHOTOS_IMPORT_COPY.denied).toContain('System Settings → Privacy & Security → Photos');
    expect(PHOTOS_IMPORT_COPY.denied).not.toContain('›');
  });
});

describe('a sample that would not open', () => {
  it('says the same three sentences on the hub and in the editor, from one constant', () => {
    expect(SAMPLE_OPEN_FAILED).toBe('The sample could not open. Your files are unchanged. Open one of your own photos instead.');
    expect(START_SECTION_COPY.sampleFailure).toBe(SAMPLE_OPEN_FAILED);
    expect(EDITOR_ACTION_ERROR_COPY.openSample).toBe(SAMPLE_OPEN_FAILED);
  });
});
