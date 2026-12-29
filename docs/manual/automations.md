# Repeat your steps on other photos

Do an edit once, save it, and let the app repeat it on a whole project or a folder. Everything runs on your computer.

For one look on many product photos (background, size, room around the product) you do not need to record anything: a
[project](project-hub.md#give-every-photo-the-same-look) does that by itself.

See it: [a short film of recording an edit and running it on a project](../readme/record-automation.webp).

## Record

1. Open one photo. In **History**, press **Record** (the round button).
2. Make the edit. The panel counts the steps.
3. Press **Stop**. A window lists the steps and says where each one will go on other photos, for example "On every photo:
   the product" or "Same spot every time: bottom right of the photo". Click such a line to change it.
4. If you want, add a rule in words, such as "skip photos with people" or "square, 1600 px, never make photos bigger".
   With a size, the photo's own plain background is carried on into the new room, and a photo that was left small says so.
5. Try it on a few photos, give it a name, and press **Save as Automation**.

What can be repeated: looks, effects and adjustments, also when you made them inside a selection; a layer's opacity and
blend mode; and text you add and pictures you place, such as a logo, as you leave them. A logo keeps its distance to the
nearest edges and its share of the photo's width. Other changes cannot be repeated yet, for example brush strokes, moving
the photo itself and the **Auto** commands. The app names each of them; it never leaves one out silently.
A crop repeats too, the same shape in the same place of every photo, and so does **Canvas Size**, as you asked for it (a
size, a share, a margin or a shape), but only in the app.

You can keep 50 automations. **Save to File…** writes one to a file, for another computer or the command line.

## Repeat it on a project

Open the project and choose **Project options ▸ Run Automation…**.

![Run Automation with three samples, a mug, a cushion and a bowl, each before and after the edit to black and white](../screenshots/automation-samples.webp)

- First you see it before and after on samples. Some automations take one (**Try on One Photo**), others up to three that
  you pick and mark **Looks right**. Then run it on the rest.
- **Stop** ends the run and keeps the finished photos.
- Photos the automation could not handle safely are held back with the reason, such as "Has a person" or "Found more than
  one product".
- Nothing in the project changes. When you like the results, export them from the same window. Closing it stops the run and
  clears the results.

## Save steps from History

If you already made the edit without recording, choose **Save These Steps…** in History, pick the first and the last step,
and give them a name. In a project, **Project options ▸ Apply Recorded Steps…** then repeats them. This one saves a new
version of each photo as it runs, so try it on a few photos first. The earlier version of each photo stays. Recorded steps
carry a copy of any Look they use, so they still work if that Look is later edited, deleted or moved to another device.

## Repeat it on a folder, from the command line

For people who use the terminal, in a checkout of the project with `npm install` done:

```sh
npm --silent run automation:run -- --automation shop.automation.json --in photos --out result
```

`--recursive` takes folders inside the folder too. The output folder must be new or empty. Two photos whose
results would have the same name (`shoe.png` and `shoe.jpg`) stop the run before anything is written: rename one of them.
You get one PNG for each photo that came out clean, and a `report.json` that names every photo that did not, with the
reason, and everything in the folder that was left out, such as links and other kinds of files:

| Reason | Meaning |
| --- | --- |
| `needs-the-app` | The automation adds text or layers. Only the app can do that; run it on a project |
| `has-a-person` | The automation says to skip photos with people |
| `needs-a-look` | The edit ran, but the result is doubtful, for example a cut-out that is not clean |
| `could-not-read` | The photo could not be opened |

The command ends with `0` when every photo came out, `2` when some were held, and `1` when nothing ran because a file, a
folder or an option was wrong. The same input always gives the same files. Use a file that the app saved; others are
refused.

## Retouch one photo by hand, from the command line

To let a terminal AI program do brush work on a single photo file (PNG, JPEG, WebP or TIFF) without opening the app:

```sh
npm --silent run hand -- guide photo.jpg "Take out the stain" --out-dir looks
npm --silent run hand -- look photo.jpg --box 600,400,1000,800 --at 900,700
npm --silent run hand -- play photo.jpg plan.json --out edited.jpg
npm --silent run hand -- adjust edited.jpg --stroke 1 --strength 0.7
```

The first command prints the guide and a picture of your photo, with a number on each place the app found for that wish.
Each result comes with `edited.sheet.jpg`, before beside after. The untouched photo and every stroke stay in `edited.jpg.hand.json` beside the output so later rounds replay cleanly from
the original, keeping its size, color profile and camera data, with the place where it was taken. Each plan belongs to one photo at a time.
