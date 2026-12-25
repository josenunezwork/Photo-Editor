import { canDragFileOut } from '@/lib/export/dragOut';
import { useTwoUpStore } from '@/state/twoUpStore';
import { useEditorStore } from '@/state/editorStore';
import { WHATS_NEW_COPY } from '@/ui/layout/menuBar/whatsNewCopy';
import type { WHATS_NEW_DAY } from '@/ui/layout/menuBar/whatsNewStore';

import type { WhatsNewTry } from './tryWhatsNew';
import {
  AllFiltersPicture, ArrowPicture, BadgePicture, DragOutPicture, HealPicture, KeysPicture, LargestFilePicture, LayoutPicture, MendPicture, PutBehindPicture,
  SameEditsPicture, ShopReadyPicture, SpecksPicture, TextStylesPicture, TwoUpPicture, type WhatsNewPicture,
} from './whatsNewPictures';

/** What a person wants to do. The page shows the groups in this order. */
const GROUPS = ['Repair', 'Cut Out', 'Text and Badges', 'Layouts', 'Arrange', 'Export and Share', 'Adjust', 'Find Your Way'] as const;

interface WhatsNewRow {
  readonly id: string;
  readonly group: (typeof GROUPS)[number];
  /** Two to four words. */
  readonly title: string;
  /** One sentence in everyday words. */
  readonly sentence: string;
  readonly picture: WhatsNewPicture;
  readonly tryIt: (app: WhatsNewTry) => Promise<unknown>;
  /** The day it reached people, as YYYY-MM-DD. */
  readonly day: string;
  /** The name for the line on Start, where two of them stand. */
  readonly short?: string;
  /** Leaves the row out where the app cannot do it. */
  readonly isHere?: () => boolean;
}

/** The page is something to look through, not an archive: older rows drop off its end. */
const MOST_ROWS = 15;

/**
 * Everything What's New shows, newest first: add a row at the top, and the compiler asks for its day in `menuBar/whatsNewStore.ts`.
 * A row is worth it when a person can now do something they could not, or no longer has to do something by hand, and can see
 * it within one press of Try It. A fix, a faster start or a tidier panel is not: it goes in the changelog alone.
 */
const WHATS_NEW = [
  {
    id: 'put-behind', group: 'Arrange', title: 'Words Behind Things', short: 'words behind a person', day: '2026-12-25', picture: PutBehindPicture,
    sentence: 'Put words or a picture behind a person or thing in the photo, and it stays behind when you move it.',
    tryIt: async (app) => {
      await app.showPhoto();
      if (await app.canRun('editor.layer.put-behind')) await app.run('editor.layer.put-behind');
      else if (await app.run('tool:text')) app.actions.showToast('Click the photo and type a word first. Then choose Layer > Put Behind…', 'info');
    },
  },
  {
    id: 'all-filters', group: 'Adjust', title: 'All Filters at a Glance', short: 'every filter on your photo', day: '2026-12-25', picture: AllFiltersPicture,
    sentence: 'See every filter on your own photo before you choose one.',
    tryIt: async (app) => { await app.showPhoto(); await app.run('editor.filter.all-filters'); },
  },
  {
    id: 'shop-ready', group: 'Cut Out', title: 'Make Shop-Ready', short: 'shop-ready photos', day: '2026-12-25', picture: ShopReadyPicture,
    sentence: 'One step puts a product straight, on a white square, with a soft shadow.',
    tryIt: async (app) => { await app.showPhoto(); await app.run('editor.image.make-shop-ready'); },
  },
  {
    id: 'largest-file', group: 'Export and Share', title: 'Fits the File Size', short: 'exports that fit a file size', day: '2026-12-25', picture: LargestFilePicture,
    sentence: 'Type the largest file a website takes, and the best quality that fits is found for you.',
    tryIt: async (app) => { await app.showPhoto(); await app.run('editor.file.export-as'); },
  },
  {
    id: 'photoshop-keys', group: 'Find Your Way', title: 'Keys You Already Know', day: '2026-12-25', picture: KeysPicture,
    sentence: 'Photoshop’s keys for filling, cutting, blend modes and many more work here too.',
    tryIt: async (app) => { await app.showPhoto(); await app.run('editor.help.keyboard-shortcuts'); },
  },
  {
    id: 'new-from-photos', group: 'Layouts', title: 'New from Photos', short: 'layouts', day: '2026-12-24', picture: LayoutPicture,
    sentence: 'Put two, three or four photos into one picture, or show a before and an after.',
    tryIt: (app) => app.run('editor.file.new-from-photos'),
  },
  {
    id: 'badges', group: 'Text and Badges', title: 'Ready-Made Badges', short: 'badges', day: '2026-12-24', picture: BadgePicture,
    sentence: 'Put a price, a discount or a “New” on the photo, in colors taken from it.',
    tryIt: async (app) => { await app.showPhoto(); await app.run('editor.layer.add-badge'); },
  },
  {
    id: 'text-styles', group: 'Text and Badges', title: 'Text That Stands Out', day: '2026-12-24', picture: TextStylesPicture,
    sentence: 'Pick a ready style for your words, and Readable keeps them clear on any photo.',
    tryIt: async (app) => { await app.showPhoto(); if (await app.run('tool:text')) await app.openOptionsList('text-styles'); },
  },
  {
    id: 'arrows', group: 'Text and Badges', title: 'Arrows', day: '2026-12-24', picture: ArrowPicture,
    sentence: 'Drag from the words to the detail you mean, and an arrow points at it.',
    tryIt: async (app) => { await app.showPhoto(); await app.run('tool-options:arrow'); },
  },
  {
    id: 'same-edits', group: 'Adjust', title: 'Same Edits, Every Photo', day: '2026-12-24', picture: SameEditsPicture,
    sentence: 'Copy one photo’s adjustments and paste them into the others you have open.',
    tryIt: async (app) => {
      await app.showPhoto();
      if (!await app.canRun('editor.edit.copy-adjustments')) {
        app.showPanels();
        if (await app.run('editor.window.go-to-properties-panel')) app.actions.showToast(WHATS_NEW_COPY.adjustFirst, 'info');
      } else if (await app.run('editor.edit.copy-adjustments') && await app.canRun('editor.edit.paste-adjustments-to-other-photos')) {
        await app.run('editor.edit.paste-adjustments-to-other-photos');
      }
    },
  },
  {
    id: 'specks', group: 'Repair', title: 'Find Specks', day: '2026-12-24', picture: SpecksPicture,
    sentence: 'The app rings the dust and small scratches, and one press cleans them all.',
    tryIt: async (app) => { await app.showPhoto('dusty'); await app.run('editor.edit.find-specks'); },
  },
  {
    id: 'one-click-healing', group: 'Repair', title: 'One-Click Healing', day: '2026-12-24', picture: HealPicture,
    sentence: 'Click a spot once and it is gone. The surface around it stays as it was.',
    tryIt: async (app) => { await app.showPhoto('dusty'); await app.run('tool:heal'); },
  },
  {
    id: 'mend-cut-out', group: 'Cut Out', title: 'Mend Cut-Out', day: '2026-12-24', picture: MendPicture,
    sentence: 'Paint back what the cut-out missed, or paint away what it should not have taken.',
    tryIt: async (app) => {
      await app.showPhoto();
      const { document } = useEditorStore.getState();
      if (!document?.selection?.bounds && !await app.run('editor.select.subject')) return;
      if (useEditorStore.getState().document?.selection?.bounds) app.actions.mendSelection();
    },
  },
  {
    id: 'two-up', group: 'Arrange', title: 'Two Photos at Once', day: '2026-12-24', picture: TwoUpPicture,
    sentence: 'See two photos side by side, and drag a layer from one to the other.',
    tryIt: async (app) => { await app.showTwoPhotos(); if (!useTwoUpStore.getState().open) await app.run('editor.view.toggle-two-up'); },
  },
  {
    id: 'drag-out', group: 'Export and Share', title: 'Drag the Photo Out', day: '2026-12-24', picture: DragOutPicture, isHere: canDragFileOut,
    sentence: 'Drag the small photo at the top of the window to your desktop or an email, and it lands as a file.',
    tryIt: async (app) => { await app.showPhoto(); await app.run('human:file:drag-photo-out'); },
  },
] as const satisfies readonly WhatsNewRow[];

/** Fails to compile when the first row and the day start-up knows part ways. */
export const NEWEST_DAY: typeof WHATS_NEW_DAY = WHATS_NEW[0].day;

export function whatsNewRows(): readonly WhatsNewRow[] {
  const rows: readonly WhatsNewRow[] = WHATS_NEW;
  return rows.filter((row) => row.isHere?.() !== false).slice(0, MOST_ROWS);
}

/** The groups that have something, each with its rows, newest first. */
export function whatsNewGroups(): readonly { readonly name: string; readonly rows: readonly WhatsNewRow[] }[] {
  const rows = whatsNewRows();
  return GROUPS.map((name) => ({ name, rows: rows.filter((row) => row.group === name) })).filter((group) => group.rows.length > 0);
}

/** The line on Start: what came since `seenDay`, two by name. */
export function whatsNewLine(seenDay: string): string | null {
  const unseen = whatsNewRows().filter((row) => row.day > seenDay);
  const named = [...unseen.filter((row) => row.short), ...unseen.filter((row) => !row.short)].slice(0, 2);
  return named.length > 0 ? WHATS_NEW_COPY.line(named.map((row) => row.short ?? row.title), unseen.length - named.length) : null;
}
