import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

// `listOpenableFilesInDirectory` returns a plain array, so a scan that filled its
// cap is indistinguishable from one that reached the end of the folder — and the
// files past the cap are never enumerated, so bulkIngest's summary cannot report
// them even as skipped. Every call site therefore has to test the returned length
// itself. These are the sites; a new one that forgets is the defect coming back,
// and no rendered assertion can see a toast that was never raised.
const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), 'utf8');

const PROJECTS_SECTION = read('../hub/ProjectsSection.tsx');
// The folder picker's scan moved out of the section into its shared helper.
const PICK_FOLDER_SOURCE = read('../hub/pickFolderAsProject.ts');
// The helper holds two scans: the desktop shell's granted-folder listing, then the
// browser directory walk inside the exported picker. Each states its own bound.
const BROWSER_PICK_START = PICK_FOLDER_SOURCE.indexOf('export async function pickFolderAsProject');
const PICK_FOLDER = PICK_FOLDER_SOURCE.slice(BROWSER_PICK_START);
const GRANT_PICK = PICK_FOLDER_SOURCE.slice(0, BROWSER_PICK_START);
// The Start tile owns the hub's folder-import tooltip.
const START_SECTION = read('../hub/StartSection.tsx');
const DOCUMENT_IO = read('../canvas/hooks/useDocumentIO.ts');

describe('every folder scan states its bound', () => {
  it('notices a truncated ingest scan in the hub Projects pane', () => {
    expect(PROJECTS_SECTION).toContain('folderScanWasTruncated(entries.length, PROJECT_FOLDER_SCAN_MAX_FILES)');
    expect(PROJECTS_SECTION).toContain("folderScanLimitNotice('ingest', PROJECT_FOLDER_SCAN_MAX_FILES)");
    expect(PROJECTS_SECTION).toContain('maxFiles: PROJECT_FOLDER_SCAN_MAX_FILES');
    for (const source of [PROJECTS_SECTION, PICK_FOLDER]) {
      expect(source.match(/maxDepth: PROJECT_DIRECTORY_SCAN_MAX_DEPTH/gu)).toHaveLength(1);
      expect(source.match(/folderScanDepthNotice\(skippedDirectoriesAtMaxDepth, PROJECT_DIRECTORY_SCAN_MAX_DEPTH\)/gu)).toHaveLength(1);
    }
    expect(PROJECTS_SECTION).not.toMatch(/maxFiles:\s*200/u);
  });

  it('states both bounds on the desktop granted-folder pick too', () => {
    expect(BROWSER_PICK_START).toBeGreaterThan(0);
    expect(GRANT_PICK).toContain('PROJECT_DIRECTORY_SCAN_MAX_DEPTH - 1');
    expect(GRANT_PICK.match(/folderScanDepthNotice\(skippedDirectoriesAtMaxDepth, PROJECT_DIRECTORY_SCAN_MAX_DEPTH\)/gu)).toHaveLength(1);
    expect(GRANT_PICK).toContain('folderScanWasTruncated(listed.value.length, GRANT_MAX_LISTED)');
    expect(GRANT_PICK).toContain("folderScanLimitNotice('ingest', PROJECT_FOLDER_SCAN_MAX_FILES)");
  });

  it('uses the limits for where the drop started and reports against that cap', () => {
    expect(DOCUMENT_IO).toContain('dropFolderScanOptions(hubOpenAtDrop)');
    expect(DOCUMENT_IO).toContain('folderScanWasTruncated(entries.length, scanOptions.maxFiles)');
    expect(DOCUMENT_IO).toContain('folderScanDepthNotice(skippedDirectoriesAtMaxDepth, scanOptions.maxDepth)');
  });

  it('notices a truncated tab import, with its own sentence', () => {
    expect(DOCUMENT_IO).toContain('folderScanWasTruncated(entries.length)');
    expect(DOCUMENT_IO).toContain("folderScanLimitNotice('tabs')");
    // The tab import takes the walk's own defaults, which is why it states no
    // caps of its own — but it must still read the shared copy helper.
    expect(DOCUMENT_IO).not.toMatch(/maxFiles:\s*200/u);
  });

  it('derives the hub folder tooltip instead of promising every image', () => {
    expect(START_SECTION).toContain('tooltip: importFolderTooltip(),');
    expect(START_SECTION).not.toContain('Open every supported image in a folder as its own tab');
  });
});
