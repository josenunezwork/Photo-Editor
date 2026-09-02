import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { makeGroupLayer, makeRasterLayer } from '@/test/factories';

import { groupCollapseActionMeta } from './groupCollapse';

describe('groupCollapseActionMeta', () => {
  it('explains missing document and missing group states', () => {
    const layer = makeRasterLayer({ id: 'base', name: 'Base' });
    const doc = createDocument({ name: 'No groups', width: 10, height: 10, layers: [layer] });

    expect(groupCollapseActionMeta(null, 'collapse')).toEqual({
      disabled: true,
      disabledReason: 'Open or create a document first',
      label: 'Collapse All Groups',
    });
    expect(groupCollapseActionMeta(doc, 'expand')).toEqual({
      disabled: true,
      disabledReason: 'Add a group first',
      label: 'Expand All Groups',
    });
  });

  it('disables commands that would not change any group', () => {
    const collapsed = makeGroupLayer({ collapsed: true, id: 'collapsed', name: 'Collapsed' });
    const expanded = makeGroupLayer({ collapsed: false, id: 'expanded', name: 'Expanded' });

    expect(groupCollapseActionMeta(createDocument({ name: 'Collapsed', width: 10, height: 10, layers: [collapsed] }), 'collapse')).toEqual({
      disabled: true,
      disabledReason: 'All groups are already collapsed',
      label: 'Collapse All Groups',
    });
    expect(groupCollapseActionMeta(createDocument({ name: 'Expanded', width: 10, height: 10, layers: [expanded] }), 'expand')).toEqual({
      disabled: true,
      disabledReason: 'All groups are already expanded',
      label: 'Expand All Groups',
    });
  });

  it('enables commands when at least one group changes', () => {
    const collapsed = makeGroupLayer({ collapsed: true, id: 'collapsed', name: 'Collapsed' });
    const expanded = makeGroupLayer({ collapsed: false, id: 'expanded', name: 'Expanded' });
    const doc = createDocument({ name: 'Mixed', width: 10, height: 10, layers: [collapsed, expanded] });

    expect(groupCollapseActionMeta(doc, 'collapse')).toEqual({
      disabled: false,
      label: 'Collapse All Groups',
    });
    expect(groupCollapseActionMeta(doc, 'expand')).toEqual({
      disabled: false,
      label: 'Expand All Groups',
    });
  });
});
