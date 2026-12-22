import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CROP_PRESETS } from '@/tools/cropPresets';
import { TOOL_LABELS } from '@/model/toolRegistry';
import { editorCommandAutomationMeta } from '@/lib/automation/recipe/editorCommands';
import { askEditorCommands } from '@/lib/command/askEditorCommands';
import { commandAliasKeywords } from '@/lib/command/commandAliases';
import { commandPaletteToolTitle } from '@/lib/command/commandPaletteCore';
import type { PaletteCommand } from '@/lib/command/commandPalette';
import { PLAIN_MENU_LABEL_WORDS } from '@/lib/shell/plainMenuLabels';
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import {
  creativeAssignmentAttemptFixtureV1,
  creativeAssignmentBriefFixtureV1,
  creativeAssignmentRegionFixtureV1,
} from './assignmentFixtures';
import type { CreativeAssignmentStageRequestV1 } from './assignmentPorts';
import type {
  CreativeAssignmentClauseV1,
  CreativeAssignmentGraphV1,
  CreativeAssignmentOperationValueV1,
} from './assignmentTypes';
import {
  creativeAssignmentFollowUpV1,
  interpretCreativeAssignmentLocallyV1,
  type CreativeAssignmentConversationV1,
  type CreativeAssignmentFollowUpKindV1,
} from './intentCompiler';
import { analysePhotoStatistics } from './photoStatistics';
import {
  readDraftScopeFollowUpV1,
  relocateDraftOperationsToScopeV1,
  type DraftScopeTargetV1,
} from './regions/draftScopeFollowUp';
import {
  interpretSubjectBackgroundRequestV1,
  readSubjectBackgroundRequest,
} from './regions/subjectBackgroundRequest';
import { issueSubjectBackgroundCapabilityV1 } from './regions/subjectBackgroundCapability';
import { describeCreativeAssignmentDraftReplyV1 } from './replyLine';
import { repairAskSpellingV1 } from './spellingRepair';

interface MenuItemPin {
  label: string;
  commandId?: string;
  menuOnly?: boolean;
  children?: MenuItemPin[];
}
interface MenuSurfacePin {
  surface: string;
  menus: { label: string; items: MenuItemPin[]; paletteOnly?: MenuItemPin[] }[];
}

function buildEditorCommands(): readonly PaletteCommand[] {
  const surfaces = JSON.parse(readFileSync('src/ui/layout/MenuBar.menuTreePin.json', 'utf8')) as MenuSurfacePin[];
  const list: PaletteCommand[] = [];
  // Ask reads registered titles; a menu-only row prints plainer words over one.
  const registered = new Map(Object.entries(PLAIN_MENU_LABEL_WORDS).map(([title, plain]) => [plain, title]));
  const visit = (items: MenuItemPin[], group: string): void => {
    for (const item of items) {
      if (item.children) {
        visit(item.children, group);
        continue;
      }
      if (item.label === '-') continue;
      const title = ((item.menuOnly && registered.get(item.label)) || item.label).replace(/^✓\s*/u, '').replace(/…$/u, '').trim();
      const id = item.commandId ?? editorCommandAutomationMeta(group, title).id;
      list.push({ id, title, group, keywords: commandAliasKeywords(title), enabled: true, run: () => {} });
    }
  };
  for (const menu of surfaces.find(surface => surface.surface === 'pro-with-document')!.menus) {
    // Rows a menu leaves out for the current layer stay registered, so Ask can still answer with them.
    visit([...menu.items, ...(menu.paletteOnly ?? [])], menu.label);
  }
  for (const [tool, title] of Object.entries(TOOL_LABELS)) {
    list.push({
      id: `tool.${tool}`,
      title: commandPaletteToolTitle(tool, title),
      group: 'Tools',
      keywords: commandAliasKeywords(title),
      enabled: true,
      run: () => {},
    });
  }
  for (const preset of CROP_PRESETS.filter(preset => preset.value !== 'free')) {
    list.push({
      id: `tool-options:crop:${preset.id}`,
      title: preset.title,
      group: 'Tool Options',
      enabled: true,
      run: () => {},
    });
  }
  return list;
}

const EDITOR_COMMANDS = buildEditorCommands();

// Synthetic photo with dark-ish midtones, warm cast, and present colour ranges so auto-correction and colour-range edits draft.
const SAMPLE_STATS = (() => {
  const count = 1200;
  const rgba = new Uint8Array(count * 4);
  for (let i = 0; i < count; i += 1) {
    const mod = i % 12;
    const rgb = mod === 0 ? [150, 55, 50]
      : mod === 1 ? [150, 125, 45]
        : mod === 2 ? [55, 135, 65]
          : mod === 3 ? [45, 130, 140]
            : mod === 4 ? [50, 80, 155]
              : mod === 5 ? [140, 55, 140]
                : [78, 64, 54];
    rgba.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], i * 4);
  }
  return analysePhotoStatistics(rgba)!;
})();

const BASE_ATTEMPT = creativeAssignmentAttemptFixtureV1();

const EMPTY_GRAPH: CreativeAssignmentGraphV1 = {
  version: 'creative-assignment-graph-v1',
  sourceDigest: BASE_ATTEMPT.source.sourceDigest,
  operations: [],
  regions: [],
  protection: null,
};

const SUBJECT_REGION = {
  ...creativeAssignmentRegionFixtureV1(),
  regionId: 'region-subject',
  acceptanceId: 'accept-subject',
  provenance: 'local-match' as const,
};

const BACKGROUND_REGION = {
  ...creativeAssignmentRegionFixtureV1(),
  regionId: 'region-background',
  acceptanceId: 'accept-background',
  maskDigest: 'a8:9x5:45:2:3',
  provenance: 'local-match' as const,
};

const SUBJECT_BG_CAPABILITY = issueSubjectBackgroundCapabilityV1(BASE_ATTEMPT, [
  SUBJECT_REGION,
  BACKGROUND_REGION,
])!;

type OperationKind = CreativeAssignmentOperationValueV1['kind'];

export type ExpectedOutcome =
  | Readonly<{ kind: 'draft'; op: OperationKind; repairedTo?: string }>
  | Readonly<{ kind: 'draft-in-area'; op: OperationKind }>
  | Readonly<{ kind: 'needs-area'; commandTitle?: string }>
  | Readonly<{ kind: 'draft-scope'; target: DraftScopeTargetV1 }>
  | Readonly<{ kind: 'steer'; followUp: CreativeAssignmentFollowUpKindV1 }>
  | Readonly<{ kind: 'tool'; commandTitle: string }>
  | Readonly<{ kind: 'engine'; commandTitles?: readonly string[] }>;

/**
 * Canonical everyday phrasing table for Ask. Add new everyday phrasings here alongside their
 * expected outcome (`draft` of an operation, `draft-in-area` inside an accepted region, `needs-area` for a part Ask
 * cannot locate (the "Drag over …" prompt), `draft-scope` relocation, `steer`, `tool`, or `engine`).
 */
export const EVERYDAY_PHRASING_SURVEY: ReadonlyArray<readonly [string, ExpectedOutcome]> = [
  // ── Steering phrasings (adjust or undo the last change, never refused for conversation length) ──
  ['a little less', { kind: 'steer', followUp: 'less' }],
  ['less', { kind: 'steer', followUp: 'less' }],
  ['a bit less', { kind: 'steer', followUp: 'less' }],
  ['slightly less', { kind: 'steer', followUp: 'less' }],
  ['not that much', { kind: 'steer', followUp: 'less' }],
  ['not so much', { kind: 'steer', followUp: 'less' }],
  ['too much', { kind: 'steer', followUp: 'less' }],
  ['tone it down', { kind: 'steer', followUp: 'less' }],
  ['tone that down a bit', { kind: 'steer', followUp: 'less' }],
  ['ease off', { kind: 'steer', followUp: 'less' }],
  ['ease off a little', { kind: 'steer', followUp: 'less' }],
  ['dial it back', { kind: 'steer', followUp: 'less' }],
  ['dial that back a bit', { kind: 'steer', followUp: 'less' }],
  ['less of that', { kind: 'steer', followUp: 'less' }],
  ['a bit less of that', { kind: 'steer', followUp: 'less' }],
  ['bit much', { kind: 'steer', followUp: 'less' }],
  ['a bit much', { kind: 'steer', followUp: 'less' }],
  ["it's a bit much", { kind: 'steer', followUp: 'less' }],
  ['pull it back', { kind: 'steer', followUp: 'less' }],
  ['turn it down a notch', { kind: 'steer', followUp: 'less' }],
  ['way too much', { kind: 'steer', followUp: 'much-less' }],
  ['far too much', { kind: 'steer', followUp: 'much-less' }],
  ['way less', { kind: 'steer', followUp: 'much-less' }],
  ['more', { kind: 'steer', followUp: 'more' }],
  ['a bit more', { kind: 'steer', followUp: 'more' }],
  ['a little more', { kind: 'steer', followUp: 'more' }],
  ['push it', { kind: 'steer', followUp: 'more' }],
  ['push it a bit', { kind: 'steer', followUp: 'more' }],
  ['go further', { kind: 'steer', followUp: 'more' }],
  ['push it further', { kind: 'steer', followUp: 'more' }],
  ['take it further', { kind: 'steer', followUp: 'more' }],
  ['way more', { kind: 'steer', followUp: 'much-more' }],
  ['a lot more', { kind: 'steer', followUp: 'much-more' }],
  ['crank it up', { kind: 'steer', followUp: 'much-more' }],
  ['go way further', { kind: 'steer', followUp: 'much-more' }],
  ['half as much', { kind: 'steer', followUp: 'half' }],
  ['cut that in half', { kind: 'steer', followUp: 'half' }],
  ['twice as much', { kind: 'steer', followUp: 'double' }],
  ['double it', { kind: 'steer', followUp: 'double' }],
  ['undo that', { kind: 'steer', followUp: 'undo' }],
  ['go back', { kind: 'steer', followUp: 'undo' }],
  ['take that back', { kind: 'steer', followUp: 'undo' }],
  ['revert that', { kind: 'steer', followUp: 'undo' }],
  ['start over', { kind: 'steer', followUp: 'reset' }],
  ['reset everything', { kind: 'steer', followUp: 'reset' }],
  ['back to the original photo', { kind: 'steer', followUp: 'reset' }],
  ['back to the first one', { kind: 'steer', followUp: 'first' }],
  ['ok, a little less please', { kind: 'steer', followUp: 'less' }],
  ['now undo that', { kind: 'steer', followUp: 'undo' }],
  ['please dial it back thanks', { kind: 'steer', followUp: 'less' }],
  ['can you go further please', { kind: 'steer', followUp: 'more' }],

  // ── Conversational prefixes and fillers across subject/background, tone, colour, and moods ──
  ['make the background white', { kind: 'draft', op: 'color-fill' }],
  ['now make the background white', { kind: 'draft', op: 'color-fill' }],
  ['ok make the background white please', { kind: 'draft', op: 'color-fill' }],
  // Background replacement: a colour or "transparent" replaces what is behind the subject matte.
  ['remove the background', { kind: 'draft', op: 'color-fill' }],
  ['make background black', { kind: 'draft', op: 'color-fill' }],
  ['make the background light grey', { kind: 'draft', op: 'color-fill' }],
  ['change the background to navy', { kind: 'draft', op: 'color-fill' }],
  ['swap the background for cream', { kind: 'draft', op: 'color-fill' }],
  ['put the product on a pale blue background', { kind: 'draft', op: 'color-fill' }],
  ['a white background', { kind: 'draft', op: 'color-fill' }],
  ['make the background transparent', { kind: 'draft', op: 'color-fill' }],
  ['cut out the subject', { kind: 'draft', op: 'color-fill' }],
  ['please make the background a warm white', { kind: 'draft', op: 'color-fill' }],
  ['can you blur the background', { kind: 'draft', op: 'gaussian-blur' }],
  ['could you soften the background please', { kind: 'draft', op: 'gaussian-blur' }],
  ['now make the subject stand out', { kind: 'draft', op: 'brightness-contrast' }],
  ['please make the product pop thanks', { kind: 'draft', op: 'brightness-contrast' }],
  ['also make it warmer', { kind: 'draft', op: 'temperature' }],
  ['and brighten it a bit', { kind: 'draft', op: 'exposure' }],
  ['then add a vignette', { kind: 'draft', op: 'vignette' }],
  ['okay make it black and white please', { kind: 'draft', op: 'vibrance' }],
  ['i want more contrast', { kind: 'draft', op: 'brightness-contrast' }],
  ['let us make it cooler', { kind: 'draft', op: 'temperature' }],
  ["let's add film grain thanks", { kind: 'draft', op: 'film-grain' }],
  ['ok can you boost vibrance please', { kind: 'draft', op: 'vibrance' }],

  // ── Bounded spelling repair over compiler vocabulary ──
  ['brigten it a bit', { kind: 'draft', op: 'exposure', repairedTo: 'brighten' }],
  ['make it brigher', { kind: 'draft', op: 'exposure', repairedTo: 'brighter' }],
  ['make it brigthen', { kind: 'draft', op: 'exposure', repairedTo: 'brighten' }],
  ['make it wamer', { kind: 'draft', op: 'temperature', repairedTo: 'warmer' }],
  ['more contast', { kind: 'draft', op: 'brightness-contrast', repairedTo: 'contrast' }],
  ['boost vibranse', { kind: 'draft', op: 'vibrance', repairedTo: 'vibrance' }],
  ['reduce satruation', { kind: 'draft', op: 'vibrance', repairedTo: 'saturation' }],
  ['make it cinmatic', { kind: 'draft', op: 'split-tone', repairedTo: 'cinematic' }],
  ['add a vignetee', { kind: 'draft', op: 'vignette', repairedTo: 'vignette' }],
  ['make it puncier', { kind: 'draft', op: 'brightness-contrast', repairedTo: 'punchier' }],
  ['make the backgrond white', { kind: 'draft', op: 'color-fill', repairedTo: 'background' }],
  ['blur the backgrond', { kind: 'draft', op: 'gaussian-blur', repairedTo: 'background' }],
  ['imporve it', { kind: 'draft', op: 'exposure', repairedTo: 'improve' }],
  ['make it look proffesional', { kind: 'draft', op: 'exposure', repairedTo: 'professional' }],

  // ── Automatic correction & shop/store/listing/website cleanup ──
  ['fix it', { kind: 'draft', op: 'exposure' }],
  ['fix this', { kind: 'draft', op: 'exposure' }],
  ['fix that', { kind: 'draft', op: 'exposure' }],
  ['fix the photo', { kind: 'draft', op: 'exposure' }],
  ['fix this photo', { kind: 'draft', op: 'exposure' }],
  ['fix my photo', { kind: 'draft', op: 'exposure' }],
  ['make it better', { kind: 'draft', op: 'exposure' }],
  ['make this better', { kind: 'draft', op: 'exposure' }],
  ['make that better', { kind: 'draft', op: 'exposure' }],
  ['make the photo better', { kind: 'draft', op: 'exposure' }],
  ['improve it', { kind: 'draft', op: 'exposure' }],
  ['improve this', { kind: 'draft', op: 'exposure' }],
  ['improve the photo', { kind: 'draft', op: 'exposure' }],
  ['make it look good', { kind: 'draft', op: 'exposure' }],
  ['make this look good', { kind: 'draft', op: 'exposure' }],
  ['make it look professional', { kind: 'draft', op: 'exposure' }],
  ['make this look professional', { kind: 'draft', op: 'exposure' }],
  ['enhance', { kind: 'draft', op: 'exposure' }],
  ['auto enhance', { kind: 'draft', op: 'exposure' }],
  ['fix the lighting', { kind: 'draft', op: 'exposure' }],
  ['fix the white balance', { kind: 'draft', op: 'temperature' }],
  ['remove the color cast', { kind: 'draft', op: 'temperature' }],
  ['clean it up', { kind: 'draft', op: 'clarity' }],
  ['clean this up', { kind: 'draft', op: 'clarity' }],
  ['clean it up for my shop', { kind: 'draft', op: 'clarity' }],
  ['clean this up for the store', { kind: 'draft', op: 'clarity' }],
  ['clean this up for the listing', { kind: 'draft', op: 'clarity' }],
  ['clean this up for the website', { kind: 'draft', op: 'clarity' }],
  ['clean up the photo for my online shop', { kind: 'draft', op: 'clarity' }],

  // ── Everyday tone, colour, mood, look, and scope phrasings ──
  ['make it warmer', { kind: 'draft', op: 'temperature' }],
  ['make it cooler', { kind: 'draft', op: 'temperature' }],
  ['brighten it', { kind: 'draft', op: 'exposure' }],
  ['darken it', { kind: 'draft', op: 'exposure' }],
  ['more contrast', { kind: 'draft', op: 'brightness-contrast' }],
  ['less contrast', { kind: 'draft', op: 'brightness-contrast' }],
  ['make it vivid', { kind: 'draft', op: 'vibrance' }],
  ['more saturated', { kind: 'draft', op: 'vibrance' }],
  ['mute the colors', { kind: 'draft', op: 'vibrance' }],
  ['less yellow', { kind: 'draft', op: 'temperature' }],
  ['pink tint', { kind: 'draft', op: 'temperature' }],
  ['tint it green', { kind: 'draft', op: 'temperature' }],
  ['lift the shadows', { kind: 'draft', op: 'shadows-highlights' }],
  ['deepen the shadows', { kind: 'draft', op: 'shadows-highlights' }],
  ['recover the highlights', { kind: 'draft', op: 'shadows-highlights' }],
  ['reduce glare', { kind: 'draft', op: 'shadows-highlights' }],
  ['more dynamic range', { kind: 'draft', op: 'shadows-highlights' }],
  ['add clarity', { kind: 'draft', op: 'clarity' }],
  ['make it sharper', { kind: 'draft', op: 'sharpen' }],
  ['blur it a little', { kind: 'draft', op: 'gaussian-blur' }],
  ['sepia', { kind: 'draft', op: 'sepia' }],
  ['subtle glow', { kind: 'draft', op: 'glow' }],
  ['dreamy', { kind: 'draft', op: 'glow' }],
  ['invert the colors', { kind: 'draft', op: 'invert' }],
  ['noir', { kind: 'draft', op: 'vibrance' }],
  ['golden hour', { kind: 'draft', op: 'temperature' }],
  ['sunset glow', { kind: 'draft', op: 'temperature' }],
  ['look like winter', { kind: 'draft', op: 'temperature' }],
  ['autumn tones', { kind: 'draft', op: 'temperature' }],
  ['pastel', { kind: 'draft', op: 'brightness-contrast' }],
  ['high key', { kind: 'draft', op: 'exposure' }],
  ['low key', { kind: 'draft', op: 'curves' }],
  ['make it moody', { kind: 'draft', op: 'curves' }],
  ['vintage', { kind: 'draft', op: 'temperature' }],
  ['make it look like film', { kind: 'draft', op: 'film-grain' }],
  ['make it appetizing', { kind: 'draft', op: 'vibrance' }],
  ['matte fade', { kind: 'draft', op: 'brightness-contrast' }],
  ['make the sky deeper', { kind: 'draft', op: 'color-range' }],
  ['richer greens', { kind: 'draft', op: 'color-range' }],
  ['make the reds pop', { kind: 'draft', op: 'color-range' }],
  ['turn the blues teal', { kind: 'draft', op: 'color-range' }],
  ['teal and orange', { kind: 'draft', op: 'split-tone' }],
  ['warm highlights and cool shadows', { kind: 'draft', op: 'split-tone' }],
  ['cool highlights and warm shadows', { kind: 'draft', op: 'split-tone' }],
  ['only the background', { kind: 'draft-scope', target: 'background' }],
  ['now only on the subject', { kind: 'draft-scope', target: 'subject' }],
  ['only the left side', { kind: 'draft-scope', target: 'left' }],
  ['only the top half', { kind: 'draft-scope', target: 'top' }],

  // ── Whole-photo crop, straighten and noise drafts (on-device, previewed before Keep) ──
  ['crop to square', { kind: 'draft', op: 'crop' }],
  ['now crop to square please', { kind: 'draft', op: 'crop' }],
  ['crop for instagram', { kind: 'draft', op: 'crop' }],
  ['crop it for instagram', { kind: 'draft', op: 'crop' }],
  ['crop 4:5', { kind: 'draft', op: 'crop' }],
  ['crop to 3:2', { kind: 'draft', op: 'crop' }],
  ['crop tighter', { kind: 'draft', op: 'crop' }],
  ['a bit tighter', { kind: 'draft', op: 'crop' }],
  ['straighten it by 2 degrees', { kind: 'draft', op: 'straighten' }],
  ['rotate by 3 degrees', { kind: 'draft', op: 'straighten' }],
  ['reduce noise', { kind: 'draft', op: 'denoise' }],
  ['remove the noise', { kind: 'draft', op: 'denoise' }],
  ['less grain', { kind: 'draft', op: 'denoise' }],
  ['make it less grainy', { kind: 'draft', op: 'denoise' }],
  ['it is too noisy', { kind: 'draft', op: 'denoise' }],
  ['can you reduce the noise please', { kind: 'draft', op: 'denoise' }],
  ['denoise it', { kind: 'draft', op: 'denoise' }],

  // ── Regional drafts inside an accepted area, and parts Ask cannot locate ──
  ['sharpen it', { kind: 'draft-in-area', op: 'sharpen' }],
  ['sharpen this', { kind: 'draft-in-area', op: 'sharpen' }],
  ['blur this a little', { kind: 'draft-in-area', op: 'gaussian-blur' }],
  ['add more clarity', { kind: 'draft-in-area', op: 'clarity' }],
  ['a bit more contrast', { kind: 'draft-in-area', op: 'brightness-contrast' }],
  ['boost vibrance', { kind: 'draft-in-area', op: 'vibrance' }],
  ['make it a bit brighter', { kind: 'draft-in-area', op: 'exposure' }],
  ['sharpen the eyes', { kind: 'needs-area', commandTitle: 'Blur / Sharpen Brush' }],
  ['brighten her face', { kind: 'needs-area' }],
  ['make the shirt warmer', { kind: 'needs-area' }],

  // ── Editor tool requests ──
  ['crop', { kind: 'tool', commandTitle: 'Crop' }],
  // The survey's 9×5 fixture is already 16:9, so the compiler has nothing to draft and the preset offer stands.
  ['crop 16:9', { kind: 'tool', commandTitle: 'Crop: 16:9' }],
  ['rotate', { kind: 'tool', commandTitle: 'Rotate 90° CW' }],
  ['rotate left', { kind: 'tool', commandTitle: 'Rotate 90° CCW' }],
  ['rotate right', { kind: 'tool', commandTitle: 'Rotate 90° CW' }],
  // With no confident on-device tilt estimate, straightening falls back to the editor's tools.
  ['straighten', { kind: 'tool', commandTitle: 'Free Transform' }],
  ['level the horizon', { kind: 'tool', commandTitle: 'Free Transform' }],
  ['flip it', { kind: 'tool', commandTitle: 'Flip Horizontal' }],
  ['flip vertical', { kind: 'tool', commandTitle: 'Flip Vertical' }],
  ['resize for instagram', { kind: 'tool', commandTitle: 'Prepare Image Sizes' }],
  ['export as jpeg', { kind: 'tool', commandTitle: EXPORT_IMAGE_COPY.title }],
  ['export as png', { kind: 'tool', commandTitle: EXPORT_IMAGE_COPY.title }],
  ['save as jpeg', { kind: 'tool', commandTitle: EXPORT_IMAGE_COPY.title }],
  ['add text', { kind: 'tool', commandTitle: 'Add Text Layer' }],
  ['add a border', { kind: 'tool', commandTitle: 'Canvas Size' }],
  ['make it smaller', { kind: 'tool', commandTitle: 'Image Size' }],
  ['remove the spot', { kind: 'tool', commandTitle: 'Healing Brush' }],
  ['can you remove this blemish please', { kind: 'tool', commandTitle: 'Healing Brush' }],
  ['now clean up the dust', { kind: 'tool', commandTitle: 'Healing Brush' }],
  // 2dbe817ca: a small defect on a named surface is a marked-spot heal request.
  ['remove blemishes on the face', { kind: 'tool', commandTitle: 'Healing Brush' }],
  ['select the subject', { kind: 'tool', commandTitle: 'Subject' }],

  // ── Generative / retouch requests routed to the image engine ──
  ['remove the car', { kind: 'engine' }],
  ['erase the powerlines', { kind: 'engine' }],
  ['remove the watermark', { kind: 'engine', commandTitles: ['Healing Brush', 'Clone'] }],
  ['remove the red promotional text', { kind: 'engine', commandTitles: ['Healing Brush', 'Clone'] }],
  ['remove the logo in the corner', { kind: 'engine', commandTitles: ['Healing Brush', 'Clone'] }],
  ['delete the person in the back', { kind: 'engine' }],
  ['replace the sky with a sunset', { kind: 'engine' }],
  ['put a cat on the moon', { kind: 'engine' }],
  ['change the shirt to blue', { kind: 'engine' }],
  ['add snow falling', { kind: 'engine' }],
  ['turn this into an oil painting', { kind: 'engine' }],
  ['whiten the teeth', { kind: 'engine' }],
  ['add sunglasses', { kind: 'engine' }],
  ['open his eyes', { kind: 'engine' }],
  ['put mountains in the distance', { kind: 'engine' }],
  ['add a coffee cup on the table', { kind: 'engine' }],
];

function carriedClauses(count: number): readonly CreativeAssignmentClauseV1[] {
  return Array.from({ length: count }, (_, index) => ({
    clauseId: `carried-${index}`,
    wording: `unsupported look ${index}`,
    required: true,
    acceptanceMethod: 'mechanical',
    operation: null,
    scope: { kind: 'whole-photo' },
    support: 'unsupported',
    assessment: 'unserved',
    dependsOn: [],
    conflictsWith: [],
  }));
}

function makeStageRequest(
  text: string,
  graph: CreativeAssignmentGraphV1 = EMPTY_GRAPH,
  clauses: readonly CreativeAssignmentClauseV1[] = [],
  conversation?: CreativeAssignmentConversationV1 | null,
): CreativeAssignmentStageRequestV1 & {
  text: string;
  conversation?: CreativeAssignmentConversationV1 | null;
  photoStatistics?: typeof SAMPLE_STATS;
} {
  return {
    attempt: BASE_ATTEMPT,
    brief: { ...creativeAssignmentBriefFixtureV1(), originalText: text, clauses: [...clauses] },
    graph,
    currentDraft: null,
    scope: { kind: 'whole-photo' },
    subjectBackgroundCapability: SUBJECT_BG_CAPABILITY,
    text,
    photoStatistics: SAMPLE_STATS,
    ...(conversation === undefined ? {} : { conversation }),
  };
}

const ACTIVE_WARM_REQUEST = interpretCreativeAssignmentLocallyV1(makeStageRequest('make it warmer'));
if (ACTIVE_WARM_REQUEST.code !== 'interpreted') {
  throw new Error('Expected baseline warm draft');
}
const WARM_GRAPH = ACTIVE_WARM_REQUEST.graph;
const STEER_CONVERSATION: CreativeAssignmentConversationV1 = {
  lastChange: { before: EMPTY_GRAPH, after: WARM_GRAPH, wordings: ['make it warmer'] },
  lastStep: { before: EMPTY_GRAPH, after: WARM_GRAPH },
  firstStep: { before: EMPTY_GRAPH, after: WARM_GRAPH },
  baselineGraph: EMPTY_GRAPH,
};

describe('everyday phrasing survey (150+ phrasings → draft / steer / tool / engine)', () => {
  it('contains at least 150 unique everyday phrasings across all outcome kinds', () => {
    expect(EVERYDAY_PHRASING_SURVEY.length).toBeGreaterThanOrEqual(150);
    const normalizedKeys = EVERYDAY_PHRASING_SURVEY.map(([phrase]) => phrase.trim().toLowerCase());
    expect(new Set(normalizedKeys).size).toBe(EVERYDAY_PHRASING_SURVEY.length);
  });

  it.each(EVERYDAY_PHRASING_SURVEY)('"%s" → %j', (phrase, expected) => {
    if (expected.kind === 'steer') {
      const follow = creativeAssignmentFollowUpV1(phrase);
      expect(follow?.kind).toBe(expected.followUp);
      // Must succeed even after 12 accumulated carried clauses in a long conversation.
      const steered = interpretCreativeAssignmentLocallyV1(
        makeStageRequest(phrase, WARM_GRAPH, carriedClauses(12), STEER_CONVERSATION),
      );
      expect(steered.code).toBe('interpreted');
      if (steered.code === 'interpreted') {
        expect(steered.brief.clauses.some(clause => clause.support === 'executable')).toBe(true);
      }
      return;
    }

    if (expected.kind === 'draft-scope') {
      expect(readDraftScopeFollowUpV1(phrase, 'local')).toBe(expected.target);
      const relocated = relocateDraftOperationsToScopeV1({
        request: makeStageRequest(phrase, WARM_GRAPH, ACTIVE_WARM_REQUEST.brief.clauses),
        baselineGraph: EMPTY_GRAPH,
        target: expected.target,
        region: expected.target === 'whole-photo' ? null : BACKGROUND_REGION,
        subjectBackgroundCapability: SUBJECT_BG_CAPABILITY,
      });
      expect(relocated).toMatchObject({ code: 'interpreted' });
      return;
    }

    if (expected.kind === 'draft-in-area') {
      const area = { ...creativeAssignmentRegionFixtureV1(), regionId: 'region-area', acceptanceId: 'accept-area' };
      const interpreted = interpretCreativeAssignmentLocallyV1({
        ...makeStageRequest(phrase, { ...EMPTY_GRAPH, regions: [area] }),
        scope: { kind: 'region', regionId: area.regionId },
      });
      expect(interpreted.code).toBe('interpreted');
      if (interpreted.code !== 'interpreted') return;
      expect(interpreted.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
      expect(interpreted.graph.operations.filter(op => op.scope.kind === 'region').map(op => op.kind)).toContain(expected.op);
      return;
    }

    if (expected.kind === 'needs-area') {
      const interpreted = interpretCreativeAssignmentLocallyV1(makeStageRequest(phrase));
      expect(interpreted.code).toBe('interpreted');
      if (interpreted.code !== 'interpreted') return;
      expect(interpreted.graph.operations).toHaveLength(0);
      expect(interpreted.brief.clauses.some(clause => clause.support === 'needs-target')).toBe(true);
      expect(askEditorCommands(EDITOR_COMMANDS, phrase)[0]?.title).toBe(expected.commandTitle);
      return;
    }

    if (expected.kind === 'draft') {
      const subjectBg = readSubjectBackgroundRequest(phrase, 'local', { width: 4000, height: 3000 });
      const interpreted = subjectBg
        ? interpretSubjectBackgroundRequestV1(
          makeStageRequest(phrase),
          subjectBg.map(item => ({
            target: item.target,
            region: item.target === 'subject' ? SUBJECT_REGION : BACKGROUND_REGION,
          })),
        )
        : interpretCreativeAssignmentLocallyV1(makeStageRequest(phrase));
      expect(interpreted.code).toBe('interpreted');
      if (interpreted.code !== 'interpreted') return;
      expect(interpreted.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
      expect(interpreted.graph.operations.map(op => op.kind)).toContain(expected.op);

      const reply = describeCreativeAssignmentDraftReplyV1({
        text: phrase,
        before: EMPTY_GRAPH,
        after: interpreted.graph,
        targetForRegion: region => (region.regionId === 'region-subject' ? 'subject' : 'background'),
      });
      expect(reply?.kind).toBe('draft');
      if (expected.repairedTo) {
        expect(repairAskSpellingV1(phrase).repairs.map(item => item.to)).toContain(expected.repairedTo);
        expect(reply?.text.toLowerCase()).toContain(expected.repairedTo.toLowerCase());
      }
      return;
    }

    // Non-draft requests: verify the local compiler leaves them unserved, then check tool vs engine routing.
    expect(readSubjectBackgroundRequest(phrase, 'local')).toBeNull();
    const localResult = interpretCreativeAssignmentLocallyV1(makeStageRequest(phrase));
    expect(localResult.code).toBe('interpreted');
    if (localResult.code !== 'interpreted') return;
    expect(localResult.graph.operations).toHaveLength(0);

    const offeredTools = askEditorCommands(EDITOR_COMMANDS, phrase);
    if (expected.kind === 'tool') {
      expect(offeredTools[0]?.title).toBe(expected.commandTitle);
      return;
    }

    expect(offeredTools.map(command => command.title)).toEqual(expected.commandTitles ?? []);
    expect(
      localResult.brief.clauses.some(
        clause =>
          clause.support === 'unsupported'
          || clause.support === 'guided'
          || clause.support === 'needs-clarification'
          || clause.support === 'needs-target',
      ),
    ).toBe(true);
  });
});
