# The pictures of the manual

One command takes all of them again in the running app, for example after a change of the app's name, logo or look:

```bash
npm run docs:pictures -- --serve dev
```

It needs about fifteen minutes and leaves `.tmp/docs-pictures/sheet.png`, one sheet with every picture. Look at it before you
commit. Names take only those pictures, and `--url` uses an app that already runs:

```bash
npm run docs:pictures -- --url http://127.0.0.1:5173/ crop looks-grid
```

- **What a picture shows** is in `scripts/docs-pictures/pictures/`: the steps that lead there, and the part of the window that
  is seen.
- **What it needs.** The made-up photos and the on-device models of the README's film, which the repo does not hold
  (`GIMPSHOP_FILM_PHOTOS` and `GIMPSHOP_FILM_MODELS` name their folders), and `ffmpeg` for the moving ones (`FFMPEG` names it when
  it is not on the path).
- **A new picture** needs a line in `scripts/docs-screenshot-manifest.ts`, its steps, a row in the table below and a place in
  its page. The compiler and `npm run docs:check` name what is missing.
- **Come close.** One picture shows one thing, and a moving one only what a still cannot explain. The alternative text says
  what one sees, because some readers hear it instead.

## The Pictures

| File | What it shows |
| --- | --- |
| `adjustments-curves.webp` | The Curves editor beside the photo it changes |
| `adjustments-slider.webp` | Moving: one slider goes up and down and the photo follows |
| `ask-recolor.webp` | Moving: a click marks a shoe, a sentence gives it another color, and the draft is compared and kept |
| `automation-samples.webp` | Three samples before and after, in Run Automation |
| `before-and-after.webp` | The line between Before and After on a restored photo |
| `color-picker.webp` | The color window with a color taken from the photo |
| `crop.webp` | The crop frame at 4:5 with its bar |
| `export.webp` | Export Image: the preview, the settings and the size of the file |
| `filters-all.webp` | All Filters on one photo |
| `history-panel.webp` | Back at the third of five steps |
| `layers-mask.webp` | Moving: painting on a mask brings the color of a cushion back |
| `layers-panel.webp` | The parts of a row in the Layers panel |
| `layers-put-behind.webp` | A word behind a shoe, and the group with a mask that does it |
| `looks-grid.webp` | The looks as pictures of the open photo, one tried on it |
| `overview-window.webp` | The whole window, its parts numbered as in the table of its page |
| `painting-heal.webp` | The Healing Brush halfway along a scratch |
| `painting-specks.webp` | Find Specks with a ring around every speck |
| `pixel-provenance.webp` | How one pixel got its color, step by step |
| `preferences.webp` | The Preferences |
| `project-photos.webp` | A project with stars, a pick and a reject |
| `projects.webp` | The Projects screen with a card for each project |
| `search-commands.webp` | A word typed into Search Commands and what it finds |
| `selections-cut-out.webp` | Moving: Subject finds the shoe, Cut Out takes the background away |
| `selections-refine-edge.webp` | The Hair Brush at work, with the rest of the photo under red |
| `selections-subject.webp` | A selected person and the bar with the next steps |
| `shop-ready-one.webp` | One product after Make Shop-Ready, with the card that says what was done |
| `shop-ready.webp` | A whole project made shop-ready |
| `sizes.webp` | One poster in other sizes |
| `start-page.webp` | The start page with photos to go on with |
| `text-styles.webp` | A headline and its ready styles |
