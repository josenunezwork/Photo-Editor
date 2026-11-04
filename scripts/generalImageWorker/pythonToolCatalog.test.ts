import { describe, expect, it } from 'vitest';
import { generalImageDefringeHelperSource, GENERAL_IMAGE_DEFRINGE_HELPER_REVISION } from './pythonPreludes';
import { describeGeneralImagePythonTools } from './pythonToolCatalog';
import { GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';

const imageId = 'sha256:b644249f0df0e800436fd6bfa6bba8af0ec9b5b9eafb6fce15fada4664da4e81';
const defringe = (describeGeneralImagePythonTools(qualifiedGeneralImagePythonTools({ imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION })) as unknown as Record<string, Record<string, string>>).defringeSubjectEdges!;

describe('defringe_subject_edges catalog entry', () => {
  it('describes the shipped v5 helper signature and its first-pass, once-per-region role', () => {
    expect(defringe.revision).toBe(GENERAL_IMAGE_DEFRINGE_HELPER_REVISION);
    expect(GENERAL_IMAGE_DEFRINGE_HELPER_REVISION).toBe('defringe-subject-edges-v5');
    expect(generalImageDefringeHelperSource()).toContain('edit_mask=None, attached_mask=None, edge_softness=1.0');
    expect(defringe.call).toContain('edit_mask=None, attached_mask=None, edge_softness=1.0');
    expect(defringe.useWhen).toContain('first pass for thin matte halos; use it at most once per region and hand worst1/worst2 to a mask-bounded image-edit');
    expect(defringe.useWhen).not.toContain('Prefer it over a generative image edit');
  });

  it('steers held objects to attached_mask instead of rectangles cut out of edit_mask', () => {
    const steer = 'Segment held or touching objects and pass them as attached_mask (or union them into subject_mask); do not cut rectangles out of edit_mask';
    expect(defringe.tuning).toContain(steer);
    expect(defringe.tuning).toContain("Wide bands are admitted only where the halo colour matches the subject's thin matte rim; off-matte structure such as held objects, hair or tubing is kept and reported");
    expect(defringe.tuning).not.toContain('protect thin accessories, hands or held objects');
    expect(defringe.handoff).toContain('segment held or touching objects and pass them as attached_mask');
    expect(defringe.handoff).not.toContain('exclude them with edit_mask');
    expect(defringe.example).not.toContain('images["subject"]');
    expect(JSON.stringify(defringe)).not.toMatch(/0\.3 ?s\b/);
  });

  it('lists the 25-key flat measurements the helper returns and the top-level image-edit boxes', () => {
    expect(defringe.returns).toContain('flat numeric dict of at most 25 keys');
    const flat = /measurements \(flat numeric dict[^)]*\)/.exec(defringe.returns)![0];
    for (const key of ['offMatteSegments', 'keptStructurePixels', 'contactEdgePixels', 'worst1..2 X0/Y0/X1/Y1/Energy']) expect(flat).toContain(key);
    for (const key of ['bandPixels', 'hardTiles', 'speckleFlipped', 'imageEditBoxes', 'matteRGB']) expect(flat).not.toContain(key);
    for (const key of ['residualBoxes and imageEditBoxes', 'matteRGB', 'outerHaloBlockedPx']) expect(defringe.returns).toContain(key);
    expect(generalImageDefringeHelperSource()).toContain('measurements (flat numbers, <= 25 keys');
  });
});
