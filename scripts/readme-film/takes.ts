// What the README's clips show: each take plays one stretch of real work on the app's built-in samples, and each clip
// cuts from the takes. Nothing here may reach a model provider: only on-device paths are played.
import type { Segment } from './cut';
import type { Stage } from './stage';

export interface Take {
  readonly scheme: 'dark' | 'light';
  readonly models: boolean;
  /** Runs off camera and leaves the first frame ready. */
  readonly prepare: (stage: Stage) => Promise<void>;
  readonly play: (stage: Stage) => Promise<void>;
}

const suggestedLookButton = (s: Stage) => s.role('button', /^Use This Look on All/);

async function suggestedLookReady(s: Stage): Promise<void> {
  await suggestedLookButton(s).waitFor({ timeout: 60_000 });
  for (let wait = 0; wait < 600 && !(await suggestedLookButton(s).isEnabled()); wait += 1) await s.pause(100);
}

/** The sample project with its suggested look put away, so the photos sit still. */
async function quietProject(s: Stage): Promise<void> {
  await s.sampleProject();
  await suggestedLookReady(s);
  await s.click(s.role('button', 'Not Now'), 0);
  await s.pause(600);
  await s.tidy();
}

const photoTile = (s: Stage, name: string) => s.role('button', name);

async function openPhoto(s: Stage, name: string): Promise<void> {
  await photoTile(s, name).dblclick();
  await s.anchor('editor-document-ready').waitFor();
  await s.idle();
}

async function menu(s: Stage, name: string, item: RegExp): Promise<void> {
  await s.click(s.role('menuitem', name));
  await s.pause(450);
  await s.click(s.role('menuitem', item), 700, { fx: 0.2 });
}

export const TAKES = {
  /** File > New Project… on an empty Projects screen, up to the new project's drop area. */
  create: {
    scheme: 'dark',
    models: false,
    prepare: async (s) => {
      await s.goto('projects');
      await s.idle();
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(600);
      await menu(s, 'File', /^New Project/);
      await s.role('textbox', 'Name').waitFor();
      await s.pause(700);
      await s.type('Spring catalog', 75);
      await s.pause(500);
      await s.click(s.role('button', 'Create Project'), 900);
      await s.pause(2600);
    },
  },

  /** An empty Projects screen, the sample project, a look tried on samples, run on all six and reviewed. */
  products: {
    scheme: 'dark',
    models: true,
    prepare: async (s) => {
      await s.goto('projects');
      await s.idle();
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(900);
      await s.click(s.role('button', 'Try a Sample Project'), 1100);
      await s.mark('opened');
      await suggestedLookReady(s);
      await s.mark('suggested');
      await s.pause(900);
      await s.click(s.role('button', 'Adjust'));
      await s.pause(500);
      const gray = s.role('radio', 'Light gray').or(s.role('button', 'Light gray')).first();
      await s.hover(gray, 800);
      await s.mark('adjusting');
      await s.click(gray, 100);
      await suggestedLookReady(s);
      await s.mark('adjusted');
      await s.pause(1300);
      await s.click(s.role('radio', 'White').or(s.role('button', 'White')).first());
      await suggestedLookReady(s);
      await s.pause(400);
      await s.hover(suggestedLookButton(s), 900);
      await s.mark('run');
      await s.click(suggestedLookButton(s), 100);
      await s.hover({ x: 720, y: 640 }, 900);
      await s.role('button', /^Keep 6/).waitFor({ timeout: 120_000 });
      await s.mark('ready');
      await s.pause(1500);
      await s.click(s.role('button', 'Project status details'), 900);
      await s.pause(700);
      await s.click(s.role('button', 'Full Review…'), 800);
      await s.anchor('review-storefront-toggle').waitFor();
      await s.mark('review');
      await s.pause(1600);
      await s.click(s.anchor('review-storefront-toggle'), 900);
      await s.pause(1300);
      await s.click(s.anchor('review-sort-most-different'), 900);
      await s.mark('sorted');
      await s.pause(2600);
      await s.click(s.role('button', /^Set Aside the \d That Differ/), 800);
      await s.mark('aside');
      await s.pause(2600);
      await s.mark('keep');
      await s.click(s.role('button', /^Keep All Ready/), 1000);
      await s.pause(3500);
    },
  },

  /** One click marks a mug, one sentence recolours it on the device. */
  recolour: {
    scheme: 'dark',
    models: true,
    prepare: async (s) => {
      await quietProject(s);
      await openPhoto(s, 'Ceramic mug');
      await s.goto('editor', { ask: 'open' });
      await s.idle();
      // Mark and clear once, so the model has already read the photo when the camera starts.
      await s.click(await s.photo(0.4, 0.55), 0);
      await s.page.getByText('This Area').first().waitFor({ timeout: 60_000 });
      await s.click(s.role('button', 'Clear area'), 0);
      await s.pause(3000);
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(600);
      const mug = await s.photo(0.4, 0.55);
      await s.click(mug, 1100);
      await s.page.getByText('This Area').first().waitFor({ timeout: 60_000 });
      await s.mark('marked');
      await s.pause(1500);
      await s.click(s.anchor('ask-composer'), 900);
      await s.type('make it green', 80);
      await s.pause(500);
      await s.mark('send');
      await s.click(s.anchor('ask-send'), 600);
      await s.role('button', 'Keep').waitFor({ timeout: 60_000 });
      await s.mark('draft');
      await s.pause(1600);
      const divider = await s.point(s.role('slider', 'Compare before and after'));
      const [left, middle, right] = await Promise.all([s.photo(0.12, 0.5), s.photo(0.42, 0.5), s.photo(0.75, 0.5)]);
      await s.drag([divider, { x: middle.x, y: divider.y }, { x: right.x, y: divider.y }, { x: left.x, y: divider.y }], 3200);
      await s.pause(500);
      await s.click(s.role('button', 'Keep'), 900);
      await s.mark('kept');
      await s.pause(1800);
    },
  },

  /** Exposure as a live effect node. */
  slider: {
    scheme: 'dark',
    models: false,
    prepare: async (s) => {
      await s.openSample('samples/scene.png');
      await s.idle();
      await s.click(s.role('button', 'Add'), 0);
      await s.pause(500);
      await s.type('exposure', 20);
      await s.pause(500);
      await s.key('Enter');
      await s.role('slider', 'Exposure').waitFor();
      await s.pause(1200);
      await s.hover(await s.photo(0.7, 0.6), 0);
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(200);
      await s.slide(s.role('slider', 'Exposure'), [0.6, 0.41, 0.5], 1100, 200);
      await s.pause(300);
    },
  },

  /** Tools, Free Transform, looks, Levels, and an exported file. */
  editor: {
    scheme: 'dark',
    models: false,
    prepare: async (s) => {
      await s.openSample('samples/scene.png');
      await s.idle();
      await s.hover(await s.photo(0.45, 0.45), 0);
      await s.pause(600);
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(500);
      for (const key of ['b', 'g', 'v']) {
        await s.key(key);
        await s.pause(650);
      }
      await s.key('Meta+t');
      await s.pause(900);
      const [corner, inner] = await Promise.all([s.photo(1, 1), s.photo(0.72, 0.72)]);
      await s.drag([corner, inner, { x: (corner.x + inner.x) / 2, y: (corner.y + inner.y) / 2 }], 2000);
      await s.pause(900);
      await s.key('Meta+z');
      await s.pause(400);
      await s.key('v');
      await s.pause(700);
      await s.mark('looks');
      for (const look of ['Warm Sunset', 'B&W Film', 'Teal & Orange']) {
        await s.hover(s.role('button', new RegExp(`^Apply ${look}`)), 800);
        await s.page.locator('[data-look-previewing="true"]', { hasText: look }).waitFor({ timeout: 5000 });
        await s.pause(1000);
      }
      await s.click(s.role('button', /^Apply Teal & Orange/), 100);
      await s.pause(1400);
      await s.mark('levels');
      await s.click(s.role('menuitem', 'Image'));
      await s.pause(400);
      await s.click(s.role('menuitem', /^Tone/), 700, { fx: 0.2 });
      await s.pause(600);
      await s.click(s.role('menuitem', /^Levels/), 800, { fx: 0.2 });
      await s.pause(900);
      await s.slide(s.role('slider', 'Gamma'), [0.2, 0.06, 0.14], 1000, 250);
      await s.pause(800);
      await s.mark('export');
      await menu(s, 'File', /^Export Image/);
      await s.pause(1600);
      await s.click(s.role('radio', /^WebP/), 900);
      await s.pause(1200);
      await s.click(s.role('radio', /^JPEG/), 700);
      await s.pause(1000);
      await s.slide(s.role('slider', 'Export quality'), [0.35, 0.7], 1000, 500);
      await s.pause(900);
      await s.click(s.role('button', /^Export 1 File/), 900);
      await s.page.getByText(/^Sent to your browser/).first().waitFor({ timeout: 30_000 });
      await s.pause(2200);
    },
  },

  /** A selection and Export Photos. */
  select: {
    scheme: 'dark',
    models: true,
    prepare: quietProject,
    play: async (s) => {
      await s.pause(400);
      await s.click(s.role('button', 'Select Photos'), 900);
      await s.pause(400);
      for (const name of ['Honey jar', 'Gift box', 'Water bottle']) {
        await s.click(s.role('checkbox', `Select “${name}”`), 500);
        await s.pause(200);
      }
      await s.pause(800);
      await s.click(s.role('button', /^Export Selected/), 900);
      await s.pause(1500);
      await s.click(s.role('radio', /^WebP/), 900);
      await s.pause(700);
      await s.slide(s.role('slider', /quality/i), [0.5, 0.8], 900, 300);
      await s.pause(1500);
    },
  },

  /** One recorded edit, saved, run on the project and exported. */
  automation: {
    scheme: 'light',
    models: true,
    prepare: async (s) => {
      // The drive library answers the system folder picker as if it were closed. Without a picker, as in Safari and
      // Firefox, the app exports a zip, and that is what this take shows.
      await s.page.evaluate(() => { Reflect.deleteProperty(window, 'showDirectoryPicker'); });
      await quietProject(s);
    },
    play: async (s) => {
      await s.pause(900);
      await s.doubleClick(photoTile(s, 'Water bottle'), 900);
      await s.mark('opening');
      await s.anchor('editor-document-ready').waitFor();
      await s.goto('editor', { ask: 'closed', workspace: 'pro' });
      await s.idle();
      await s.tidy();
      await s.mark('photo');
      await s.pause(500);
      await s.click(s.role('button', /^Expand History panel/), 900);
      await s.pause(500);
      await s.click(s.anchor('history-record'), 700);
      await s.pause(900);
      await s.mark('edit');
      await s.click(s.role('button', 'Brightness-Contrast'), 900);
      await s.pause(700);
      await s.slide(s.role('slider', 'Brightness'), [0.6, 0.55], 900, 200);
      await s.slide(s.role('slider', 'Contrast'), [0.6, 0.54], 900, 200);
      await s.pause(700);
      await s.mark('stop');
      await s.click(s.role('button', 'Stop'), 900);
      await s.pause(1300);
      await s.click(s.role('textbox', 'Name'), 800);
      await s.key('Meta+a');
      await s.type('Brighter products', 60);
      await s.pause(500);
      await s.mark('save');
      await s.click(s.role('button', 'Save as Automation'), 900);
      await s.pause(1500);
      await s.click(s.role('button', 'Run on this project'), 600);
      await s.mark('project');
      await s.pause(2500);
      await s.click(s.role('button', 'Brighter products'));
      await s.pause(1200);
      await s.mark('samples');
      for (const name of ['Ceramic mug', 'Water bottle', 'Honey jar']) await s.click(s.role('checkbox', name), 500);
      await s.click(s.role('button', 'Preview Samples'), 700);
      const approvals = s.page.getByRole('checkbox', { name: 'Looks right' });
      await approvals.nth(2).waitFor({ timeout: 60_000 });
      await s.mark('previewed');
      await s.pause(1300);
      for (const index of [0, 1, 2]) await s.click(approvals.nth(index), 550);
      await s.pause(300);
      await s.click(s.role('button', 'Save for This Project'), 800);
      const check = s.role('button', 'Check Other Photos');
      await check.waitFor({ timeout: 30_000 });
      await s.mark('check');
      await s.pause(700);
      await s.click(check, 800);
      const exportReady = s.role('button', /^Export Ready Photos/);
      await exportReady.waitFor({ timeout: 60_000 });
      await s.mark('checked');
      await s.pause(900);
      await s.click(exportReady, 900);
      await s.page.getByText('Exported 3 photos as a zip.').first().waitFor({ timeout: 60_000 });
      await s.mark('exported');
      await s.pause(2600);
    },
  },
} as const satisfies Record<string, Take>;

export interface Still {
  /** File name under docs/readme. */
  readonly file: string;
  readonly models: boolean;
  readonly prepare: (stage: Stage) => Promise<void>;
}

const HUB_PROJECTS = [
  { name: 'Studio props', colorLabel: 'none', photos: ['Hand cream', 'Gift box', 'Sparkling can'] },
  { name: 'Travel', colorLabel: 'purple', photos: ['Water bottle', 'Hand cream'] },
  { name: 'Hillside shoot', colorLabel: 'red', photos: ['scene'] },
  { name: 'Pantry', colorLabel: 'yellow', photos: ['Honey jar', 'Sparkling can', 'Ceramic mug'] },
  { name: 'Gift guide', colorLabel: 'green', photos: ['Gift box', 'Ceramic mug', 'Hand cream', 'Honey jar'] },
  { name: 'Kitchen & table', colorLabel: 'orange', photos: ['Ceramic mug', 'Water bottle', 'Honey jar', 'Gift box'] },
  { name: 'Spring catalog', colorLabel: 'blue', photos: ['Sparkling can', 'Honey jar', 'Water bottle', 'Ceramic mug', 'Gift box', 'Hand cream'] },
] as const;

async function addText(s: Stage, text: string, size: number, fx: number, fy: number): Promise<void> {
  await s.key('t');
  await s.pause(300);
  await s.click(await s.photo(fx, fy), 0);
  await s.pause(600);
  await s.type(text, 10);
  await s.key('Meta+Enter');
  await s.pause(700);
  // The size field changes the text layer that is selected, so it is set after the text is placed.
  await s.click(s.role('spinbutton', 'Text font size'), 0);
  await s.pause(200);
  await s.key('Meta+a');
  await s.type(size.toString(), 10);
  await s.key('Enter');
  await s.pause(500);
}

export const STILLS = {
  /** Text layers over the sample scene, with one adjustment open. */
  editor: {
    file: 'readme-editor-layers.jpg',
    models: false,
    prepare: async (s) => {
      await s.openSample('samples/scene.png');
      await s.idle();
      await addText(s, 'Golden Hour', 150, 0.06, 0.08);
      await addText(s, 'Evening light over the hills', 58, 0.062, 0.28);
      await s.click(s.role('button', 'scene'), 0);
      await s.click(s.role('button', 'Add'), 0);
      await s.pause(500);
      await s.type('color temperature', 20);
      await s.pause(500);
      await s.key('Enter');
      const pad = await s.box(s.role('slider', 'Temperature'));
      const middle = { x: pad.x + pad.width / 2, y: pad.y + pad.height / 2 };
      await s.drag([middle, { x: middle.x + 34, y: middle.y - 6 }], 300);
      await s.idle();
      await s.tidy();
    },
  },

  /** Projects made from the built-in sample photos. */
  hub: {
    file: 'readme-project-hub.jpg',
    models: false,
    prepare: async (s) => {
      await s.sampleHub(HUB_PROJECTS);
      await s.goto('projects');
      await s.idle();
      await s.tidy();
    },
  },

  /** The sample project with its suggested look ready. */
  project: {
    file: 'readme-project-photos.jpg',
    models: true,
    prepare: async (s) => {
      await s.sampleProject();
      await suggestedLookReady(s);
      await s.click(s.role('button', 'Adjust'), 0);
      await suggestedLookReady(s);
      await s.pause(800);
      await s.tidy();
    },
  },
} as const satisfies Record<string, Still>;

export interface Clip {
  /** File name under docs/readme. */
  readonly file: string;
  readonly width: number;
  readonly fps: number;
  /** Page area in CSS pixels; the whole page when left out. */
  readonly crop?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly segments: readonly Segment[];
}

const TITLE = 'GIMPshop Web\nA layered photo editor that runs in your browser';
const END = 'GIMPshop Web\nRuns in your browser. Everything you saw ran on this device.\nOpen source, MIT';

export const CLIPS = {
  recolour: {
    file: 'clip-recolour.gif', width: 800, fps: 15,
    segments: [{ take: 'recolour', from: 'start', to: 'end' }],
  },
  slider: {
    file: 'clip-live-slider.gif', width: 720, fps: 9,
    segments: [{ take: 'slider', from: 'start+0.2', to: 'end-0.4' }],
  },
  look: {
    file: 'clip-catalogue-look.gif', width: 800, fps: 8,
    crop: { x: 180, y: 202, width: 1240, height: 290 },
    segments: [
      { take: 'products', from: 'suggested-1.4', to: 'suggested+0.4' },
      { take: 'products', from: 'adjusting-0.9', to: 'adjusted+1.2' },
    ],
  },
  review: {
    file: 'clip-review-differ.gif', width: 880, fps: 12,
    segments: [
      { take: 'products', from: 'run-0.9', to: 'ready+0.8' },
      { take: 'products', from: 'review+0.4', to: 'keep' },
    ],
  },
  automation: {
    file: 'record-automation.gif', width: 960, fps: 12,
    segments: [
      { take: 'automation', from: 'start', to: 'opening', caption: 'A project of product photos' },
      { take: 'automation', from: 'photo', to: 'edit', caption: 'Open one photo, press Record' },
      { take: 'automation', from: 'edit', to: 'stop', caption: 'Edit it: brightness and contrast' },
      { take: 'automation', from: 'stop', to: 'save', caption: 'Stop: the edit becomes a step' },
      { take: 'automation', from: 'save', to: 'samples', caption: 'Save it, run it on the project' },
      { take: 'automation', from: 'samples', to: 'check', caption: 'Preview three samples, approve them' },
      { take: 'automation', from: 'check', to: 'checked', caption: 'Check the other photos' },
      { take: 'automation', from: 'checked', to: 'end', caption: 'Export the three that are ready' },
    ],
  },
  teaser: {
    file: 'showcase-teaser.gif', width: 800, fps: 10,
    segments: [
      { take: 'recolour', from: 'marked-0.9', to: 'marked+0.8' },
      { take: 'recolour', from: 'send-1.6', to: 'draft+1.6' },
      { take: 'products', from: 'sorted-1.2', to: 'aside+1.2' },
    ],
  },
  showcase: {
    file: 'showcase.mp4', width: 1920, fps: 60,
    segments: [
      { card: TITLE, seconds: 2.2 },
      { take: 'create', from: 'start+0.3', to: 'end-1', speed: 2, caption: 'Start a project of your own' },
      { take: 'products', from: 'start+0.4', to: 'opened', caption: 'Or try the sample project' },
      { take: 'products', from: 'opened', to: 'suggested', speed: 4, caption: 'A look is tried on three photos' },
      { take: 'products', from: 'suggested+0.4', to: 'adjusted+1', caption: 'Adjust it before anything runs' },
      { take: 'products', from: 'run-0.6', to: 'ready+1.2', caption: 'Then use it on all six, on this device' },
      { take: 'products', from: 'review+0.6', to: 'aside+0.9', caption: 'Review puts the odd ones first' },
      { take: 'recolour', from: 'marked-1.6', to: 'marked+1.4', caption: 'One click marks the mug' },
      { take: 'recolour', from: 'marked+1.4', to: 'draft+0.4', caption: 'Say what to change' },
      { take: 'recolour', from: 'draft+0.4', to: 'kept', caption: 'Compare, then Keep' },
      { take: 'editor', from: 'start+0.4', to: 'looks-0.6', caption: 'Tools and Free Transform' },
      { take: 'editor', from: 'looks', to: 'levels', caption: 'Looks preview as you point at them' },
      { take: 'editor', from: 'levels', to: 'export-0.6', speed: 1.5, caption: 'Levels, as an editable effect' },
      { take: 'automation', from: 'photo', to: 'save', speed: 4, caption: 'Record an edit once' },
      { take: 'automation', from: 'save', to: 'check', speed: 4, caption: 'Save it, approve three samples' },
      { take: 'automation', from: 'check', to: 'end-0.8', speed: 1.5, caption: 'Run it on the rest, then export' },
      { take: 'select', from: 'start', to: 'end-1', speed: 3, caption: 'Export some, or all' },
      { card: END, seconds: 2.6 },
    ],
  },
} as const satisfies Record<string, Clip>;
