import { describe, expect, it } from 'vitest';
import { generalImageDefringeHelperSource, generalImagePythonHelperSource, GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME, GENERAL_IMAGE_DEFRINGE_HELPER_REVISION, GENERAL_IMAGE_FLOOR_SHADOW_COMPOSITE_HELPER_NAME, GENERAL_IMAGE_FLOOR_SHADOW_COMPOSITE_HELPER_REVISION, GENERAL_IMAGE_GLASS_RECESS_HELPER_NAME, GENERAL_IMAGE_GLASS_RECESS_HELPER_REVISION, GENERAL_IMAGE_MERGE_CANDIDATE_REGIONS_HELPER_NAME, GENERAL_IMAGE_MERGE_CANDIDATE_REGIONS_HELPER_REVISION, GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME, GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME, GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_REVISION, GENERAL_IMAGE_REFINE_OVERLAY_RESIDUE_HELPER_NAME, GENERAL_IMAGE_REFINE_OVERLAY_RESIDUE_HELPER_REVISION, GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME, GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_REVISION } from './pythonPreludes';
import { describeGeneralImagePythonToolOverview, describeGeneralImagePythonTools } from './pythonToolCatalog';
import { GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';

const imageId = 'sha256:b644249f0df0e800436fd6bfa6bba8af0ec9b5b9eafb6fce15fada4664da4e81';
const defringe = (describeGeneralImagePythonTools(qualifiedGeneralImagePythonTools({ imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION })) as unknown as Record<string, Record<string, string>>).defringeSubjectEdges!;

describe('defringe_subject_edges catalog entry', () => {
  it('describes the shipped v6 helper signature and its first-pass, once-per-region role', () => {
    expect(defringe.revision).toBe(GENERAL_IMAGE_DEFRINGE_HELPER_REVISION);
    expect(GENERAL_IMAGE_DEFRINGE_HELPER_REVISION).toBe('defringe-subject-edges-v6');
    expect(generalImageDefringeHelperSource()).toContain('edit_mask=None, attached_mask=None, edge_softness=1.0');
    expect(defringe.call).toContain('edit_mask=None, attached_mask=None, edge_softness=1.0');
    expect(generalImageDefringeHelperSource()).toContain('smooth_outline="auto", speckle_px=48, hole_px=2048):');
    expect(defringe.call).toContain('speckle_px=48, hole_px=2048)');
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
    for (const key of ['offMatteSegments', 'keptStructurePixels', 'contactEdgePixels', 'revertedSegments', 'outerHaloBlockedPx', 'outerHaloBlockedSegments', 'holeContoursIgnored', 'haloOutPxMax', 'worst1..2 X0/Y0/X1/Y1', 'worst1Energy']) expect(flat).toContain(key);
    // Bias, the median halo width and worst2Energy left the flat dict for the four new keys.
    for (const key of ['bandPixels', 'hardTiles', 'speckleFlipped', 'imageEditBoxes', 'matteRGB', 'haloBias', 'haloInPxMedian', 'worst2Energy', '/Energy']) expect(flat).not.toContain(key);
    for (const key of ['residualBoxes and imageEditBoxes', 'matteRGB', 'outerHaloBlockedPx', 'holeContoursIgnored', 'haloBiasBefore/haloBiasAfter']) expect(defringe.returns).toContain(key);
    expect(generalImageDefringeHelperSource()).toContain('measurements (flat numbers, <= 25 keys');
  });

  it('says an edit_mask equal to the subject blocks the outer halo and gives the 6 px dilation', () => {
    expect(defringe.inputs).toContain('An edit_mask equal to subject_mask blocks the outer halo band where pale rims sit (outerHaloBlockedPx > 0 shows it): pass the region dilated by 6 px intersected with task permission');
    expect(defringe.inputs).toContain('binary_dilation(subject, iterations=6) & permitted after from scipy import ndimage, or omit edit_mask');
    expect(defringe.inputs).toContain('pass a held clipboard, cup or tool here');
    expect(defringe.inputs).toContain('holeContoursIgnored');
    expect(defringe.tuning).toContain('never equal to subject_mask: dilate the region by 6 px and intersect it with permission');
    expect(defringe.tuning).not.toContain('Pass edit_mask to confine it to the cited box');
    // Every dilation radius in the entry is the 6 px that the planner guidance (modelContract) also states.
    expect([...JSON.stringify(defringe).matchAll(/dilat\w* (?:the region )?(?:by )?(\d+) px|iterations=(\d+)/g)].map(m => m[1] ?? m[2])).toEqual(['6', '6', '6']);
  });
});

describe('add_contact_shadow and harmonize_subject_to_scene catalog entries', () => {
  const catalog = describeGeneralImagePythonTools(qualifiedGeneralImagePythonTools({ imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION })) as unknown as Record<string, Record<string, string>>;

  it('describes both helpers as first-line routes with image-edit only after a reviewed helper candidate', () => {
    expect(catalog.addContactShadow!.useWhen).toMatch(/^First-line route when the goal, a requirement or a critique says a pasted product or person floats/);
    expect(catalog.addContactShadow!.useWhen).toContain('run it before any image-edit for that shadow');
    expect(catalog.addContactShadow!.useWhen).toContain("use one for a ground contact only after this helper's reviewed candidate still fails");
    expect(catalog.harmonizeSubjectToScene!.useWhen).toMatch(/^First-line route when a critique or an open finding says a pasted subject's tone/);
    expect(catalog.harmonizeSubjectToScene!.useWhen).toContain('not on a subject the goal says to preserve exactly unless a critique cites the mismatch');
    expect(catalog.harmonizeSubjectToScene!.useWhen).toContain("only after this helper's reviewed candidate still shows it");
    for (const entry of [catalog.addContactShadow!, catalog.harmonizeSubjectToScene!]) expect(JSON.stringify(entry)).not.toContain('also fine');
  });

  it('lists the ringSharpness measurement the helper now returns', () => {
    expect(catalog.addContactShadow!.returns).toContain('flat numeric dict of at most 18 keys');
    expect(catalog.addContactShadow!.returns).toContain('componentsGrounded (parts given a contact shadow)');
    expect(catalog.addContactShadow!.call).toContain('components="all", bridge_gap_px=0, protect_mask=None, fill_floor_holes_px=None, subject_matte=None)');
    expect(catalog.addContactShadow!.returns).toContain('seamBoxes');
    expect(catalog.harmonizeSubjectToScene!.call).toContain('feather_px=2.0, close_px=None, protect_mask=None, scene_mask=None)');
    expect(catalog.harmonizeSubjectToScene!.inputs).toContain('floor as scene_mask');
    expect(catalog.addContactShadow!.inputs).toContain('pass the union of every product or person mask in one call');
    expect(catalog.addContactShadow!.returns).toContain('ringSharpness (mean added vertical L* gradient on pixels darkened by more than 10 L*');
    expect(generalImagePythonHelperSource(GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME)).toContain('"ringSharpness": _shd_ring_sharpness(');
  });
});

describe('refine_mask_edges and recolor_to_target catalog entries', () => {
  const catalog = describeGeneralImagePythonTools(qualifiedGeneralImagePythonTools({ imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION })) as unknown as Record<string, Record<string, string>>;

  it('offers the edge refiner after segmentation and before a recolour, cut-out or shadow mask, with its shipped signature', () => {
    const refine = catalog.refineMaskEdges!;
    expect(refine.revision).toBe(GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_REVISION);
    expect(refine.call).toBe('refine_mask_edges(image_rgba, mask, *, radius_px=3) [global]');
    expect(generalImagePythonHelperSource(GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME)).toContain('def refine_mask_edges(image_rgba, mask, *, radius_px=3):');
    expect(refine.useWhen).toMatch(/^After segmentation and before a mask drives a recolour, a cut-out or a shadow/);
    expect(refine.handoff).toContain('may lose up to a third of its width');
    expect(describeGeneralImagePythonToolOverview(qualifiedGeneralImagePythonTools({ imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION }))).toHaveProperty('refineMaskEdges');
  });

  it('describes recolour edge refinement as the default with a switch back to v4', () => {
    const recolor = catalog.recolorToTarget!;
    expect(recolor.call).toContain('grow_px=4, refine_edges=True, ');
    expect(generalImagePythonHelperSource(GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME)).toContain('grow_px=4,\n                      refine_edges=True, protect_mask=None, unmix_edges=True, texture=1.0, exclude_white_holes=True, protect_hardware=True):');
    expect(recolor.inputs).toContain('grow_px=0 with refine_edges=False and unmix_edges=False changes nothing outside edit_mask');
    expect(recolor.returns).toContain('edgesRefined');
  });

  it('tells the planner to pass the kept details as protect_mask instead of cutting them out of the mask by hand', () => {
    const recolor = catalog.recolorToTarget!;
    expect(recolor.revision).toBe('recolor-to-target-v10');
    expect(recolor.call).toContain('refine_edges=True, protect_mask=None, unmix_edges=True, texture=1.0, exclude_white_holes=True, protect_hardware=True) [global]');
    expect(recolor.inputs).toContain('protect_hardware True (default)');
    expect(recolor.useWhen).toContain('the parts to keep (a label, logo, handles, piping, legs) as protect_mask, rather than thresholding colours or cutting kept parts out of the mask by hand');
    expect(recolor.useWhen).toContain('Leave refine_edges, grow_px, unmix_edges and exclude_white_holes at their defaults unless a measurement shows a problem.');
    expect(recolor.inputs).toContain('protect_mask: one HxW mask or a list of up to 4');
    expect(recolor.returns).toContain('protectedPixels, protectEdgeUnmixed');
    const source = generalImagePythonHelperSource(GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME);
    for (const key of ['protectedPixels', 'protectEdgeUnmixed', 'whiteHolesExcluded']) expect(source).toContain(`"${key}":`);
    expect(source).toContain('if not 1 <= len(masks) <= 4:');
  });

  it('names the edge counts the helper returns, says a source hue left means the region stops short, and forbids hand-patched edges', () => {
    const recolor = catalog.recolorToTarget!;
    const source = generalImagePythonHelperSource(GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME);
    for (const key of ['outerEdgeUnmixed', 'outerEdgeSourceHuePixels', 'outerEdgeFlecks', 'protectEdgeSourceHuePixels', 'protectEdgeFlecks', 'whiteHolesExcluded']) {
      expect(recolor.returns).toContain(key);
      expect(source).toContain(`"${key}":`);
    }
    expect(recolor.useWhen).toContain('above zero after the helper usually means the region mask stops short of the object (extend the region on device');
    expect(recolor.useWhen).toContain('do not patch and do not spend a paid image-edit on perimeter flecks');
    expect(recolor.useWhen).toContain('Never patch edges with hand-written per-pixel code');
    expect(recolor.inputs).toContain('unmix_edges True (default)');
    expect(recolor.inputs).toContain('exclude_white_holes True (default)');
    expect(source).toContain('unmix_edges=False with texture=0 is recolor-to-target-v6 exactly.');
  });

  it('names the texture ratio, says softened texture is fixed by the texture parameter and not by sharpening, and pins texture=0 to v7', () => {
    const recolor = catalog.recolorToTarget!;
    const source = generalImagePythonHelperSource(GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME);
    expect(recolor.returns).toContain('textureRatio');
    expect(source).toContain('"textureRatio":');
    expect(recolor.useWhen).toContain('below about 0.85 reads as softened');
    expect(recolor.useWhen).toContain('softened texture is fixed by texture=1 (the default), not by sharpening afterwards or by hand-written per-pixel code.');
    expect(recolor.inputs).toContain('texture 0-1 (default 1) keeps that share of the surface\'s fine texture at the source\'s own lightness amplitude');
    expect(source).toContain('texture=0 is recolor-to-target-v7 exactly.');
    expect(source).toContain('raise ValueError("texture must be between 0 and 1")');
  });

  it('advertises unmix_overlay_text for post-image-edit plateRects compositing, white-backdrop cleanup, and shadow-gated unmix-first', () => {
    const unmix = catalog.unmixOverlayText!;
    expect(unmix).toBeDefined();
    expect(unmix.revision).toBe(GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_REVISION);
    expect(unmix.call).toContain('unmix_overlay_text(image_rgba, overlay_mask, *, mode="auto", base_rgba=None, plate_mask=None, edit_mask=None, overlay_color="auto", clean_white_backdrop=True)');
    expect(unmix.useWhen).toContain('Run the bounded image-edit FIRST on the grown text mask');
    expect(unmix.useWhen).toContain('mode="plates"');
    expect(unmix.useWhen).toContain('NEVER call unmix_overlay_text with mode="auto"');
    expect(unmix.useWhen).toContain('plateRects');
    expect(unmix.useWhen).toContain('hasDropShadow == 0');
    expect(unmix.returns).toContain('plateRects');
    expect(unmix.returns).toContain('hasDropShadow');
    expect(unmix.returns).toContain('unmixFirstAllowed');
    expect(unmix.returns).toContain('whiteBackdropCleanedPx');
    expect(describeGeneralImagePythonToolOverview(qualifiedGeneralImagePythonTools({ imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION }))).toHaveProperty('unmixOverlayText');
    const source = generalImagePythonHelperSource(GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME);
    for (const key of ['isTranslucent', 'hasDropShadow', 'unmixFirstAllowed', 'overlayAlpha', 'platesRecovered', 'whiteBackdropCleanedPx', 'residualChromaP95']) expect(source).toContain(`"${key}":`);
  });

  it('advertises glass_recess as the first-line deterministic bank-wide glass helper for glass-realism requests', () => {
    const glass = catalog.glassRecess!;
    expect(glass).toBeDefined();
    expect(glass.revision).toBe(GENERAL_IMAGE_GLASS_RECESS_HELPER_REVISION);
    expect(glass.call).toContain('glass_recess(image_rgba, pane_mask, light_dir="top-right", *, depth_strength=0.78, contact_strength=0.72, glass_attenuation=0.42, reflection_strength=0.20, seed=0, min_pane_px=48, erode_px=0, feather_px=0.5, edit_mask=None)');
    expect(glass.useWhen).toContain('First-line route');
    expect(glass.useWhen).toContain('connected pane');
    expect(glass.useWhen).toContain('darker back cavity');
    expect(glass.useWhen).toContain('contact occlusion');
    expect(glass.useWhen).toContain('continuous low-contrast bank-wide reflection');
    expect(glass.useWhen).toContain('outer 2 px bezel jamb strictly non-brightening');
    expect(glass.useWhen).toContain('image service only if');
    expect(glass.returns).toContain('meanSignedLumaDelta');
    expect(glass.returns).toContain('meanPositiveBrightening');
    expect(glass.returns).toContain('paneCount');
    expect(glass.returns).toContain('featherPx');
    expect(describeGeneralImagePythonToolOverview(qualifiedGeneralImagePythonTools({ imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION }))).toHaveProperty('glassRecess');
    const source = generalImagePythonHelperSource(GENERAL_IMAGE_GLASS_RECESS_HELPER_NAME);
    for (const key of ['paneCount', 'panesEdited', 'meanAbsRgbDelta', 'meanSignedLumaDelta', 'meanPositiveBrightening', 'contactPanes', 'featherPx']) expect(source).toContain(`"${key}":`);
  });

  it('advertises composite_floor_shadow for transferring a floor-only shadow from one candidate onto another inside the approved area', () => {
    const helper = catalog.compositeFloorShadow!;
    expect(helper).toBeDefined();
    expect(helper.revision).toBe(GENERAL_IMAGE_FLOOR_SHADOW_COMPOSITE_HELPER_REVISION);
    expect(helper.call).toContain('composite_floor_shadow(base_rgba, shadow_rgba, floor_mask, *, source_rgba=None, subject_mask=None, edit_mask=None, strength=1.0, feather_px=2.0, darken_only=True, neutral=True)');
    expect(helper.useWhen).toContain('floor contact/cast shadow');
    expect(helper.useWhen).toContain('images["previous-candidate"]');
    expect(helper.useWhen).toContain('ADR 0163');
    expect(helper.inputs).toContain('subject_mask');
    expect(helper.inputs).toContain('edit_mask');
    const overview = describeGeneralImagePythonToolOverview(qualifiedGeneralImagePythonTools({ imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION }));
    expect(overview).toHaveProperty('compositeFloorShadow');
    expect((overview as Record<string, unknown>).compositeFloorShadow).not.toHaveProperty('returns');
    expect((overview as Record<string, unknown>).compositeFloorShadow).not.toHaveProperty('handoff');
    const source = generalImagePythonHelperSource(GENERAL_IMAGE_FLOOR_SHADOW_COMPOSITE_HELPER_NAME);
    for (const key of ['floorPixels', 'changedPixels', 'shadowPixels', 'meanDarkening', 'maxDarkening', 'meanLumaDelta', 'maxChannelDelta']) expect(source).toContain(`"${key}":`);
  });

  it('advertises refine_overlay_residue for refining ghost outlines and mottling on a reviewed candidate using the original as the map', () => {
    const helper = catalog.refineOverlayResidue!;
    expect(helper).toBeDefined();
    expect(helper.revision).toBe(GENERAL_IMAGE_REFINE_OVERLAY_RESIDUE_HELPER_REVISION);
    expect(helper.call).toContain('refine_overlay_residue(base_rgba, source_rgba, overlay_mask, *, edit_mask=None, boxes=None, overlay_color="auto", antialias_px=5, protect_mask=None, clean_white_backdrop=True)');
    expect(helper.useWhen).toContain('images["previous-candidate"] or images["REPAIR"]');
    expect(helper.useWhen).toContain('source_rgba as the exact letter-footprint map');
    expect(helper.useWhen).toContain('instead of starting over from the source');
    expect(helper.inputs).toContain('boxes:');
    const overview = describeGeneralImagePythonToolOverview(qualifiedGeneralImagePythonTools({ imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION }));
    expect(overview).toHaveProperty('refineOverlayResidue');
    expect((overview as Record<string, unknown>).refineOverlayResidue).not.toHaveProperty('returns');
    expect((overview as Record<string, unknown>).refineOverlayResidue).not.toHaveProperty('handoff');
    const source = generalImagePythonHelperSource(GENERAL_IMAGE_REFINE_OVERLAY_RESIDUE_HELPER_NAME);
    for (const key of ['footprintPixels', 'residuePixelsFound', 'residuePixelsFixed', 'maxDeltaBefore', 'maxDeltaAfter', 'boxFiltered']) expect(source).toContain(`"${key}":`);
  });

  it('advertises merge_candidate_regions for merging named regions from two candidates in linear light', () => {
    const helper = catalog.mergeCandidateRegions!;
    expect(helper).toBeDefined();
    expect(helper.revision).toBe(GENERAL_IMAGE_MERGE_CANDIDATE_REGIONS_HELPER_REVISION);
    expect(helper.call).toContain('merge_candidate_regions(base_rgba, donor_rgba, donor_mask, *, source_rgba=None, mode="replace", strength=1.0, feather_px=2.5, protect_mask=None, people_mask=None, edit_mask=None, neutral=True)');
    expect(helper.useWhen).toContain('darken_ratio');
    expect(helper.useWhen).toContain('luma_match');
    expect(helper.inputs).toContain('people_mask');
    expect(helper.inputs).toContain('edit_mask');
    const overview = describeGeneralImagePythonToolOverview(qualifiedGeneralImagePythonTools({ imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION }));
    expect(overview).toHaveProperty('mergeCandidateRegions');
    expect((overview as Record<string, unknown>).mergeCandidateRegions).not.toHaveProperty('returns');
    expect((overview as Record<string, unknown>).mergeCandidateRegions).not.toHaveProperty('handoff');
    const source = generalImagePythonHelperSource(GENERAL_IMAGE_MERGE_CANDIDATE_REGIONS_HELPER_NAME);
    for (const key of ['activePixels', 'changedPixels', 'protectedPixels', 'peopleProtectedPixels', 'shadowPixels', 'meanDarkening', 'maxDarkening', 'lumaMatchGain']) expect(source).toContain(`"${key}":`);
  });
});
