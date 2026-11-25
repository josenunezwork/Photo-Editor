import { describe, expect, it } from 'vitest';
import {
  findDisallowedPostEditUnmixCall,
  requiresOverlayTextRestoration,
} from './overlayTextGuard';
import { requestContract } from './requestContract';

describe('overlayTextGuard', () => {
  it('applies restoration only to overlay removal on the retained image', () => {
    for (const goal of ['Remove the red promotional text.', 'Erase the diagonal watermark across the mailbox.']) {
      expect(requiresOverlayTextRestoration(requestContract(goal))).toBe(true);
    }
    for (const goal of [
      'Remove the white background.',
      'Make the locker dark blue.',
      'Remove the text from the mailbox door without changing the door seams.',
      'Replace the backdrop with white and remove the caption.',
    ]) {
      expect(requiresOverlayTextRestoration(requestContract(goal))).toBe(false);
    }
    expect(requiresOverlayTextRestoration(requestContract('Remove the text from the photo of the mailbox door.'))).toBe(true);
  });

  it('allows unmix_overlay_text with mode="plates" and base_rgba set to the edited result', () => {
    const ok = [
      'def edit(images, context):',
      '    src = images[context["sourceAssetId"]]',
      '    base = images["REPAIR"]',
      '    mask = images["mask"][..., 3] > 0',
      '    r = unmix_overlay_text(src, mask, mode="plates", base_rgba=base, clean_white_backdrop=True)',
      '    return {"pixels": r["pixels"], "summary": "ok", "measurements": r["measurements"]}',
    ].join('\n');
    expect(findDisallowedPostEditUnmixCall(ok)).toBeNull();
  });

  it('allows programs that do not call unmix_overlay_text or only mention it in comments or strings', () => {
    const commentOnly = [
      'def edit(images, context):',
      '    # Do not call unmix_overlay_text(src, mask, mode="auto") here',
      '    note = "skipped unmix_overlay_text(src, mask)"',
      '    return {"kind": "observation", "summary": note, "measurements": {}}',
    ].join('\n');
    expect(findDisallowedPostEditUnmixCall(commentOnly)).toBeNull();
  });

  it('rejects mode="auto", mode="unmix", omitted mode, and missing/None base_rgba after an image edit', () => {
    const autoCall = [
      'def edit(images, context):',
      '    r = unmix_overlay_text(src, allowed, mode="auto", edit_mask=allowed)',
      '    return {"pixels": r["pixels"], "summary": "bad", "measurements": {}}',
    ].join('\n');
    expect(findDisallowedPostEditUnmixCall(autoCall)).toEqual({ line: 2, reason: 'non-plates-mode' });

    const defaultModeCall = [
      'def edit(images, context):',
      '    r = unmix_overlay_text(src, allowed, base_rgba=images["REPAIR"])',
      '    return {"pixels": r["pixels"], "summary": "bad", "measurements": {}}',
    ].join('\n');
    expect(findDisallowedPostEditUnmixCall(defaultModeCall)).toEqual({ line: 2, reason: 'non-plates-mode' });

    const unmixModeCall = [
      'def edit(images, context):',
      "    r = unmix_overlay_text(src, allowed, mode='unmix', base_rgba=images['REPAIR'])",
      '    return {"pixels": r["pixels"], "summary": "bad", "measurements": {}}',
    ].join('\n');
    expect(findDisallowedPostEditUnmixCall(unmixModeCall)).toEqual({ line: 2, reason: 'non-plates-mode' });

    const missingBase = [
      'def edit(images, context):',
      "    r = unmix_overlay_text(src, allowed, mode='plates')",
      '    return {"pixels": r["pixels"], "summary": "bad", "measurements": {}}',
    ].join('\n');
    expect(findDisallowedPostEditUnmixCall(missingBase)).toEqual({ line: 2, reason: 'missing-base-rgba' });

    const noneBase = [
      'def edit(images, context):',
      "    r = unmix_overlay_text(src, allowed, mode='plates', base_rgba=None)",
      '    return {"pixels": r["pixels"], "summary": "bad", "measurements": {}}',
    ].join('\n');
    expect(findDisallowedPostEditUnmixCall(noneBase)).toEqual({ line: 2, reason: 'missing-base-rgba' });

    // Catches a second disallowed call even when the first call used mode='plates'.
    const mixedCalls = [
      'def edit(images, context):',
      "    plates = unmix_overlay_text(src, permitted, mode='plates', base_rgba=base)",
      "    recovered = unmix_overlay_text(src, permitted, mode='auto', edit_mask=permitted)",
      '    return {"pixels": recovered["pixels"], "summary": "bad", "measurements": {}}',
    ].join('\n');
    expect(findDisallowedPostEditUnmixCall(mixedCalls)).toEqual({ line: 3, reason: 'non-plates-mode' });
  });
});
