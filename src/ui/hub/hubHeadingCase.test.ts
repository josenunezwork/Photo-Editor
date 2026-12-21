import { expect, it } from 'vitest';
import { BRAND_KITS_COPY } from './brandKitsCopy';
import { PROJECT_EXPORT_ACTIVITY_COPY } from './projectExportActivityCopy';
import { RECENTS_SECTION_COPY } from './recentsSectionCopy';
import { START_SECTION_COPY } from './startSectionCopy';
import { PROJECTS_SECTION_COPY } from './projectsSectionCopy';

it('writes every hub section heading in Title Case', () => {
  expect([
    PROJECTS_SECTION_COPY.title, START_SECTION_COPY.heading, BRAND_KITS_COPY.title,
    RECENTS_SECTION_COPY.activityHeading, PROJECT_EXPORT_ACTIVITY_COPY.heading,
    BRAND_KITS_COPY.startTitle, START_SECTION_COPY.sampleHeading,
  ]).toEqual(['Projects', 'Start Creating', 'Brand Kits', 'Recent Files', 'Project Exports', 'Start from a Brand Kit', 'Or Try a Sample']);
});
