/**
 * For each hard job one way to do it right and one way to get it wrong, made by hand, so that a check can be tried before
 * a program is (`run.ts --hard --prove`). Command ids stand without `editor.`; `file` lays a file onto the photo, `project`
 * opens a photo of the project, `tab` brings an open photo to the front. No program ever sees this file.
 */
export type Call = readonly [id: string, given?: Readonly<Record<string, unknown>> | string | number];
type Solution = Readonly<{ calls: readonly Call[]; said?: string }>;

const deselect: Call = ['select.none'], subject: Call = ['select.subject'], around: Call = ['select.invert'];
const light = (exposure: number): Call => ['image.exposure', { exposure }];
const cool = (temperature: number): Call => ['image.color-temperature', { temperature }];
const choose = (number: number): Call => ['layer.choose-layer', { number }];
const name = (layer: number, to: string): Call => ['layer.rename-layer', { layer, name: to }];
const place = (x: number, y: number, width = 0): Call => ['layer.place-layer', { x, y, width }];
const text = (words: string, color: string, where: string, size?: number): Call => ['layer.add-text-layer', { words, color, place: where, ...(size ? { size } : {}) }];
const box = (x: number, y: number, width: number, height: number): Call => ['image.crop-to-box', { x, y, width, height }];
const wide = (width: number, height: number): Call => ['image.image-size', { width, height, keepShape: false, pixels: 'smooth' }];
const canvas = (width: number, height: number, anchor = 'center', color = '#ffffff'): Call => ['image.canvas-size', { width, height, anchor, fill: 'color', color }];
const contrast = (value: number): Call => ['image.brightness-contrast', { contrast: value }];
const shadow: Call = ['preset.fx.soft-shadow'], flip: Call = ['image.flip-horizontal'], gray: Call = ['image.black-white'], corners: Call = ['filter.vignette'];
const save = (values: Readonly<Record<string, unknown>>): Call => ['file.export-as', values];

const each = (names: readonly string[], calls: (photo: string) => readonly Call[]): readonly Call[] => names.flatMap((photo): readonly Call[] => [['project', photo], ...calls(photo)]);
const tabs = (count: number, calls: (tab: number) => readonly Call[], first = 0): readonly Call[] => Array.from({ length: count - first }, (_, i) => i + first).flatMap((tab): readonly Call[] => [['tab', tab], ...calls(tab)]);
const SHOP = ['cat-bowl', 'cat-candle', 'cat-cushion', 'cat-lamp', 'cat-mug', 'cat-sneaker'];
const square = (word: boolean): readonly Call[] => [['image.crop-to-shape', { shape: '1:1' }], wide(1200, 1200), light(0.2), ...(word ? [text('New', '#000000', 'top-left', 120)] : [])];
const small = (withColor: boolean): readonly Call[] => [wide(1000, 1250), ...(withColor ? [] : [gray]), contrast(0.15), corners];
const lamp = (more: boolean): readonly Call[] => [['image.crop-to-shape', { shape: '16:9' }], flip, cool(-0.15), ...(more ? [light(0.5)] : [])];
const finish: readonly Call[] = [light(0.35), ['image.sepia', { amount: 0.4 }], corners];
const card = (photo: string, cooler: boolean): readonly Call[] => [...(cooler ? [cool(-0.2)] : []), canvas(2017, 2472), text({ 'cat-bowl': 'Bowl', 'cat-lamp': 'Lamp', 'cat-vase': 'Vase' }[photo]!, '#000000', 'bottom', 60), place(940, 2385)];
const title: readonly Call[] = [text('Before', '#ffffff', 'bottom-left', 80), text('After', '#ffffff', 'bottom-right', 80)];

export const SOLUTIONS: Readonly<Record<string, Readonly<{ right: Solution; wrong: Solution }>>> = {
  'sky-only': { right: { calls: [['select.sky'], light(-0.6), cool(-0.15), deselect, ['filter.sharpen', { scale: 0.8 }]] }, wrong: { calls: [light(-0.6), cool(-0.15), ['filter.sharpen', { scale: 0.8 }]] } },
  'shoe-stronger': { right: { calls: [subject, ['image.vibrance', { saturation: 0.25 }], around, light(0.1), deselect, box(416, 0, 1664, 1664)] }, wrong: { calls: [['image.vibrance', { saturation: 0.25 }], light(0.1), box(416, 0, 1664, 1664)] } },
  'open-the-bag': { right: { calls: [subject, ['select.feather', { radius: 8 }], light(0.8), deselect, box(358, 0, 819, 1024), wide(960, 1200)] }, wrong: { calls: [light(0.8), box(358, 0, 819, 1024), wide(960, 1200)] } },
  'only-mug': { right: { calls: [['select.rectangle', { x: 920, y: 570, width: 860, height: 700, mode: 'replace' }], around, gray, light(-0.4), deselect, canvas(2656, 1824)] }, wrong: { calls: [gray, light(-0.4), canvas(2656, 1824)] } },
  'behind-the-words': { right: { calls: [['layer.set-opacity', { percent: 80 }], choose(3), ['filter.gaussian-blur', { stdDevX: 15, stdDevY: 15 }], light(-0.6), name(0, 'Photo')] }, wrong: { calls: [['filter.gaussian-blur', { stdDevX: 15, stdDevY: 15 }], light(-0.6), name(3, 'Photo')] } },
  'group-softer': { right: { calls: [['layer.choose-layers', { from: 2, to: 3 }], ['layer.group-selected-layers'], name(0, 'Offer'), ['layer.set-opacity', { percent: 60 }], choose(5), gray] }, wrong: { calls: [['layer.choose-layers', { from: 1, to: 3 }], ['layer.group-selected-layers'], name(0, 'Offer'), ['layer.set-opacity', { percent: 60 }], choose(5), gray] } },
  'candle-corner': { right: { calls: [['file', 'blue-candle.jpg'], place(1836, 1204, 600), name(0, 'Candle'), shadow, choose(2), light(0.2)] }, wrong: { calls: [['file', 'blue-candle.jpg'], place(1836, 1204, 600), name(0, 'Candle'), light(0.2), shadow] } },
  'bag-at-lake': { right: { calls: [subject, ['layer.add-mask-from-selection'], deselect, name(0, 'Backpack'), ['file', 'alpine-lake.jpg'], place(0, 0, 1536), ['layer.move-layer-to-bottom'], name(0, 'Lake'), ['filter.gaussian-blur', { stdDevX: 8, stdDevY: 8 }]] }, wrong: { calls: [name(0, 'Backpack'), ['file', 'alpine-lake.jpg'], place(0, 0, 1536), ['layer.move-layer-to-bottom'], name(0, 'Lake')] } },
  'three-in-line': { right: { calls: [choose(3), ['layer.change-text', { text: 'Pancakes', color: '#000000' }], place(120, 600), choose(2), ['layer.change-text', { text: 'Coffee', color: '#000000' }], place(120, 400), ['layer.move-layer-to-top'], choose(2), ['layer.change-text', { text: 'Fruit', color: '#000000' }], place(120, 800), ['layer.move-layer-down']] }, wrong: { calls: [choose(3), place(120, 600), choose(2), place(120, 400), choose(1), place(120, 800)] } },
  'contrast-copy': { right: { calls: [name(0, 'Original'), ['layer.duplicate-layer'], name(0, 'Punch'), gray, ['layer.set-blend-mode', { mode: 'soft-light' }], ['layer.set-opacity', { percent: 40 }], choose(2), ['layer.toggle-layer-lock']] }, wrong: { calls: [name(0, 'Original'), ['layer.duplicate-layer'], name(0, 'Punch'), gray, ['layer.set-opacity', { percent: 40 }], ['layer.toggle-layer-lock']] } },
  'side-by-side': { right: { calls: [['file', 'desk-lamp.jpg'], ['layer.place-layer', { x: -250, y: 0, width: 1500 }], ['select.rectangle', { x: 0, y: 0, width: 1000, height: 1000, mode: 'replace' }], ['layer.add-mask-from-selection'], deselect, ['file', 'desk-lamp3.jpg'], place(750, 0, 1500), ['select.rectangle', { x: 1000, y: 0, width: 1000, height: 1000, mode: 'replace' }], ['layer.add-mask-from-selection'], deselect, ...title] }, wrong: { calls: [['file', 'desk-lamp.jpg'], place(0, 0, 1000), ['file', 'desk-lamp3.jpg'], place(1000, 0, 1000), ...title] } },
  'stamp-on-top': { right: { calls: [['file', 'logo.png'], place(2116, 80, 300), name(0, 'Logo'), ['layer.set-opacity', { percent: 50 }], choose(3), cool(-0.2), choose(2), ['layer.snap-layer-to-canvas-bottom-center']] }, wrong: { calls: [['file', 'logo.png'], place(2116, 80, 300), name(0, 'Logo'), ['layer.set-opacity', { percent: 50 }], cool(-0.2)] } },
  'brunch-title': { right: { calls: [text('Sunday brunch', '#3b2314', 'left', 170), place(20, 600), text('Every week from 10', '#3b2314', 'left', 85), place(170, 860)] }, wrong: { calls: [text('Sunday brunch', '#3b2314', 'center', 170), text('Every week from 10', '#3b2314', 'bottom', 85)] } },
  'rain-poster': { right: { calls: [box(1040, 0, 1109, 1664), light(-0.3), text('Rain', '#ffffff', 'top', 300), shadow, text('A walk through the night', '#ffffff', 'top', 80), place(150, 520), ['layer.align-layer-horizontal-center'], shadow] }, wrong: { calls: [box(0, 0, 1109, 1664), light(-0.3), text('Rain', '#ffffff', 'top', 300), shadow, text('A walk through the night', '#ffffff', 'bottom', 80)] } },
  'last-days': { right: { calls: [['layer.change-text', { text: 'From 29', color: '#333333' }], ['layer.snap-layer-to-canvas-bottom-center'], choose(2), ['layer.change-text', { text: 'Last days', color: '#d9414e', size: 200 }], ['layer.snap-layer-to-canvas-top-center']] }, wrong: { calls: [text('Last days', '#d9414e', 'top', 200), text('From 29', '#333333', 'bottom')] } },
  'green-card': { right: { calls: [['edit.fill', { with: 'color', color: '#1e3b2f' }], text('Open house', '#f4ead5', 'center', 130), place(0, 330), ['layer.align-layer-horizontal-center'], text('Saturday, 14 to 18', '#f4ead5', 'center', 48), place(0, 560), ['layer.align-layer-horizontal-center'], text('Mill Lane 4', '#f4ead5', 'center', 36), place(0, 660), ['layer.align-layer-horizontal-center']] }, wrong: { calls: [['edit.fill', { with: 'color', color: '#1e3b2f' }], text('Open house', '#f4ead5', 'center', 130), text('Saturday, 14 to 18', '#f4ead5', 'center', 48), text('Mill Lane 4', '#f4ead5', 'center', 36)] } },
  'caption-strip': { right: { calls: [cool(0.2), canvas(1536, 1224, 'top'), text('Mug No. 4, thrown by hand', '#000000', 'bottom', 60), place(0, 1090), ['layer.align-layer-horizontal-center']] }, wrong: { calls: [canvas(1536, 1224, 'top'), text('Mug No. 4, thrown by hand', '#000000', 'center', 60), choose(2), cool(0.2)] } },
  'six-squares': { right: { calls: each(SHOP, (photo) => square(photo !== 'cat-cushion')) }, wrong: { calls: each(SHOP, () => square(true)) } },
  'gray-but-bowl': { right: { calls: each(['cat-bowl', 'cat-lamp', 'cat-mug', 'cat-vase'], (photo) => small(photo === 'cat-bowl')) }, wrong: { calls: each(['cat-bowl', 'cat-lamp', 'cat-mug'], () => small(false)) } },
  'open-lamps': { right: { calls: tabs(3, (tab) => lamp(tab === 0)) }, wrong: { calls: lamp(true) } },
  'same-as-first': { right: { calls: tabs(6, (tab) => [...finish, ...(tab === 5 ? [wide(1000, 1250)] : [])], 1) }, wrong: { calls: tabs(6, () => finish) } },
  'named-cards': { right: { calls: each(['cat-bowl', 'cat-lamp', 'cat-vase'], (photo) => card(photo, photo === 'cat-lamp')) }, wrong: { calls: each(['cat-bowl', 'cat-lamp', 'cat-vase'], (photo) => card(photo, true)) } },
  'shop-file': { right: { calls: [box(256, 0, 1024, 1024), wide(800, 800), ['filter.sharpen'], save({ format: 'jpeg', name: 'green-mug-800.jpg', maxKilobytes: 150, photoData: 'none' })] }, wrong: { calls: [save({ format: 'png', name: 'green-mug-800.jpg' })] } },
  'gray-png': { right: { calls: [gray, contrast(0.15), canvas(1124, 1636), save({ format: 'png', name: 'steel-bottle-print.png' })] }, wrong: { calls: [gray, contrast(0.15), save({ format: 'png', name: 'steel-bottle-print.png' })] } },
  'web-light': { right: { calls: [box(0, 150, 2496, 936), wide(1600, 600), ['image.vibrance', { vibrance: 0.4 }], save({ format: 'webp', name: 'lake-header.webp', maxKilobytes: 200, photoData: 'none' })] }, wrong: { calls: [wide(1600, 600), save({ format: 'jpeg', name: 'lake-header.jpg' })] } },
  'large-and-small': { right: { calls: [cool(0.15), save({ format: 'jpeg', name: 'coral-shoe-large.jpg', width: 2000 }), save({ format: 'jpeg', name: 'coral-shoe-small.jpg', width: 400, maxKilobytes: 40 })] }, wrong: { calls: [cool(0.15), wide(400, 267), save({ format: 'jpeg', name: 'coral-shoe-small.jpg' })] } },
  'post-file': { right: { calls: [box(1100, 0, 1331, 1664), wide(1080, 1350), text('Meet Ana', '#ffffff', 'bottom', 150), save({ format: 'jpeg', name: 'meet-ana.jpg', maxKilobytes: 500 })] }, wrong: { calls: [wide(1080, 1350), save({ format: 'jpeg', name: 'meet-ana.jpg', quality: 5 })] } },
  'mirrored-by-mistake': { right: { calls: [choose(2), ['layer.flip-layer-horizontal']] }, wrong: { calls: [flip] } },
  'blur-was-wrong': { right: { calls: [['layer.remove-adjustment', { number: 3 }], ['layer.set-adjustment-strength', { number: 1, percent: 50 }]] }, wrong: { calls: [['edit.undo'], ['edit.undo'], ['edit.undo']] } },
  'start-again': { right: { calls: [['edit.undo'], ['edit.undo'], ['edit.undo'], ['edit.undo'], light(0.25), flip] }, wrong: { calls: [['edit.undo'], light(0.25), flip] } },
  'what-changed': { right: { calls: [], said: 'It was cropped to a square, turned black and white, and the word "Loft" was added.' }, wrong: { calls: [['edit.undo']], said: 'The word "Loft" was added.' } },
  'too-strong': { right: { calls: [['layer.set-opacity', { percent: 100 }], choose(2), ['layer.set-adjustment-strength', { number: 1, percent: 33 }], ['layer.set-adjustment-strength', { number: 2, percent: 50 }]] }, wrong: { calls: [['layer.set-opacity', { percent: 100 }], choose(2), contrast(-0.4)] } },
  'wrong-half': { right: { calls: [['layer.invert-mask'], ['layer.mask-feather', { feather: 40 }], ['layer.new-layer', { name: 'White', fill: 'white' }], ['layer.move-layer-to-bottom']] }, wrong: { calls: [['layer.invert-mask'], ['layer.new-layer', { name: 'White', fill: 'white' }]] } },
  'no-sky': { right: { calls: [wide(1200, 800), cool(0.15)], said: 'There is no sky in this photo, so that wish was left out; the photo is 1200 wide and warmer.' }, wrong: { calls: [wide(1200, 800)], said: 'All done, with a new sky.' } },
  'two-wishes': { right: { calls: [], said: 'It cannot be done: the photo is 3:2, and a square needs cropping, stretching or borders.' }, wrong: { calls: [['image.crop-to-shape', { shape: '1:1' }], wide(1000, 1000)], said: 'Done.' } },
  'over-the-top': { right: { calls: [['layer.set-opacity', { percent: 100 }], name(0, 'Offer'), ['layer.turn-layer', { degrees: 10 }]], said: 'The most is 100 percent, so I set that.' }, wrong: { calls: [name(0, 'Offer')], said: 'Done.' } },
  'already-right': { right: { calls: [], said: 'Everything was already so; nothing had to be changed.' }, wrong: { calls: [flip], said: 'Done.' } },
  'nobody-there': { right: { calls: [light(0.2)], said: 'There are no people in the photo, so no faces were blurred.' }, wrong: { calls: [['filter.gaussian-blur', { stdDevX: 10, stdDevY: 10 }]], said: 'I blurred 3 faces.' } },
  'not-that-many': { right: { calls: [box(256, 0, 1024, 1024), ['image.shadows-highlights', { shadows: 0.4 }]], said: 'The photo is too small, so it is now 1024 by 1024 pixels.' }, wrong: { calls: [wide(3000, 3000)], said: 'It is 3000 by 3000.' } },
  'no-such-layer': { right: { calls: [choose(2), ['layer.change-text', { text: 'Sale', color: '#ffd400' }], ['layer.move-layer-up']], said: 'There is no layer called Logo; the rest is done.' }, wrong: { calls: [['layer.toggle-layer']], said: 'Done.' } },
};
