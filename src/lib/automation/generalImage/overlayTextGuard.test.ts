import { describe, expect, it } from 'vitest';
import {
  findDisallowedPostEditUnmixCall,
  isOverlayTextRemovalIntent,
} from './overlayTextGuard';

describe('overlayTextGuard', () => {
  it('matches overlay-text removal intents and excludes background removals', () => {
    expect(isOverlayTextRemovalIntent(['Remove the red promotional text.'])).toBe(true);
    expect(isOverlayTextRemovalIntent(['Erase the diagonal watermark across the mailbox.'])).toBe(true);
    expect(isOverlayTextRemovalIntent(['Remove the white background.'])).toBe(false);
    expect(isOverlayTextRemovalIntent(['Make the locker dark blue.'])).toBe(false);
  });

  it('keeps requests to erase product lettering separate from promotional overlays', () => {
    const doorText = 'Remove the text from the mailbox door without changing the door seams.';
    expect(isOverlayTextRemovalIntent([doorText])).toBe(false);
    expect(isOverlayTextRemovalIntent([doorText], ['Remove the red promotional overlay across the mailbox.'])).toBe(false);
    expect(isOverlayTextRemovalIntent(['Remove the red promotional text from the mailbox door.'], [doorText])).toBe(true);
    expect(isOverlayTextRemovalIntent(['Remove the text from the photo of the mailbox door.'])).toBe(true);
    expect(isOverlayTextRemovalIntent(['Clean up the product photo.'], ['Remove the red promotional overlay.'])).toBe(true);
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
