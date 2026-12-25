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
  is seen. The photos are the made-up ones of the README's film, which the repo does not hold; `GIMPSHOP_FILM_PHOTOS` names
  their folder.
- **A new picture** needs a line in `scripts/docs-screenshot-manifest.ts`, its steps, a row in the table below and a place in
  its page. The compiler and `npm run docs:check` name what is missing.
- **Come close.** One picture shows one thing. The alternative text says what one sees, because some readers hear it instead.
- **A moving picture** only where a still cannot explain it. These need `ffmpeg`; `FFMPEG` names it when it is not on the path.

## The Pictures

| File | What it shows |
| --- | --- |
