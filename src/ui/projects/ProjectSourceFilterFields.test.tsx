// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ProjectSourceFilterFields } from './ProjectSourceFilterFields';
import { EMPTY_PROJECT_PHOTO_QUERY } from './projectPhotoQueryModel';
import type { ProjectSourceInventory } from './projectSourceDiscoveryModel';

afterEach(cleanup);

const EMPTY_INVENTORY: ProjectSourceInventory = {
  snapshots: 0,
  linkedFiles: 0,
  cloudPlaceholders: 0,
  otherDeviceFiles: 0,
  editableSnapshots: 0,
  flattenedSnapshots: 0,
  unspecifiedSnapshots: 0,
  withVersions: 0,
  withoutVersions: 0,
};

describe('ProjectSourceFilterFields focus ring', () => {
  it('uses the shared focus-ring class on the inventory disclosure summary', () => {
    const { container } = render(
      <ProjectSourceFilterFields
        inventory={EMPTY_INVENTORY}
        onChange={vi.fn()}
        query={{ ...EMPTY_PROJECT_PHOTO_QUERY }}
      />,
    );
    const summary = container.querySelector<HTMLElement>('[data-project-source-inventory="true"] summary');
    expect(summary).not.toBeNull();
    expect(summary?.className ?? '').toContain('focus-ring');
    expect(summary?.className ?? '').not.toContain('focus-visible:outline-none');
    expect(summary?.className ?? '').not.toContain('focus-visible:ring-');
  });
});
