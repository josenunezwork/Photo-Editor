# What the app can do, and what it cannot

For deciding if Creative Gates fits a job. How each thing is done is in the [manual](manual/README.md). Where this page and
the app disagree, the app is right: please correct the page.

- [Files](#files)
- [Editing](#editing)
- [Deliver For Print](#deliver-for-print)
- [Many photos](#many-photos)
- [Changing a photo with words](#changing-a-photo-with-words)
- [Where it runs, and where your work is](#where-it-runs-and-where-your-work-is)
- [Programs and AI agents](#programs-and-ai-agents)

## Files

| Can it… | Answer | In detail |
| --- | --- | --- |
| open my photos? | **Yes** | JPEG, PNG, WebP, AVIF, TIFF, BMP, HEIC and SVG. Of a moving GIF, the first picture. [All types](manual/documents-and-files.md#which-files-open) |
| open camera RAW files? | **In part** | DNG, Nikon NEF and Sony ARW, developed with the white balance of the camera. There are no RAW settings |
| open Photoshop files? | **In part** | PSD and PSB with layers, groups, masks, blend modes and the common layer styles. Simple text stays text. Smart Objects, shapes and most adjustment layers become pictures of what they looked like. A CMYK file opens as one flat picture with approximate colors |
| write Photoshop files? | **In part** | PSD with layers, groups, masks and most styles. Adjustment layers are left out, and text in a box, on a curve or with decorations becomes a picture. [What each layered format keeps](manual/saving-and-export.md#files-with-layers) |
| open PDF, Illustrator, EPS or GIMP's XCF? | **No** | Save them as PNG, or XCF as ORA, in the program that made them |
| export what I need? | **Yes** | JPEG, PNG, WebP, TIFF, BMP, PDF, SVG, PSD and OpenRaster, and AVIF where the browser can write it. [Which one to take](manual/saving-and-export.md#which-format) |
| keep 16 bits per color? | **In part** | It calculates with 16 bits. A project file and a 16-bit TIFF keep them; **Projects** and all other formats keep 8 |
| keep a wide color space, such as Display P3? | **No** | Photos are converted to sRGB when they open, and every export is sRGB |
| keep the camera and place written in a photo? | **No** | Exports always leave them out. Your name and copyright can be put in |

## Editing

| Can it… | Answer | In detail |
| --- | --- | --- |
| change an adjustment later? | **Yes** | Adjustments, live filters, masks, layer styles, text and shapes stay open to change, also in a saved file. Brush strokes and [photo filters](manual/filters.md) change the pixels; for those there is Undo |
| undo after the photo was closed? | **No** | The steps end with the tab. Photos in a project keep [older versions](manual/project-hub.md#version-history) |
| use Smart Objects? | **In part** | They protect a layer from painting and open its contents in a tab. The contents must keep their size, and nothing nests |
| edit single color channels? | **In part** | Brushes can [paint into red, green or blue](manual/painting.md#painting-into-one-channel). There are no spot colors |
| repeat steps on other photos? | **In part** | Looks, adjustments, effects, crops and added text can be [recorded](manual/automations.md). Brush strokes cannot |
| use Photoshop plug-ins or action files? | **No** | |
| edit video, animation or 3D? | **No** | |

## Deliver For Print

| Can it… | Answer | In detail |
| --- | --- | --- |
| make a file for a print shop that takes RGB? | **Yes** | TIFF, PDF or JPEG in full size, with the sRGB profile inside. The **Print** preset says whether the photo has enough pixels for a paper size |
| make a CMYK file? | **No** | No separations, no ink limits, no spot colors. **CMYK Halftone** is a look; its file is RGB too |
| show on screen how a print will look? | **No** | There is no soft proof and no choice of a printer profile |
| print by itself? | **No** | Export a file and print that |

Many print shops and photo services convert sRGB themselves. If yours insists on CMYK or on a certain profile, finish the
file in a program made for print. This is not planned here.

## Many photos

| Can it… | Answer | In detail |
| --- | --- | --- |
| give a whole shoot the same look? | **Yes** | In a [project](manual/project-hub.md#give-every-photo-the-same-look), up to 5,000 photos |
| do that for a folder, without the window? | **Yes** | With the [batch tools](BATCH_TOOLS.md), from the command line |
| say which photos of a folder are blurred, crooked or cut off? | **In part** | `photos:check` names what it measures and says "look" where it is unsure. It sees no scratch and no wrong product. [More](BATCH_TOOLS.md#what-is-wrong-with-each-photo) |
| tell good results from bad ones? | **In part** | It holds back what it doubts and says why. A person looks and presses **Keep** |
| go on while the app is closed? | **No** | A run waits. Open the app again and press **Resume** in Activity |
| let several people work on one project? | **No** | You can send a project as a [file](manual/project-hub.md#portable-project-archives-gimpshoproj) |

## Changing a photo with words

| Can it… | Answer | In detail |
| --- | --- | --- |
| do what I say, on my own computer? | **In part** | [Ask](manual/ask.md) changes light, color, mood, crop, background and single things you click. It says when it cannot do something |
| make bigger changes, such as putting a slice of lemon on a saucer? | **In part** | With the [image engine](manual/general-image-editing.md). You set it up yourself, it uses an online AI service, and it can cost money |
| put my product into a new scene, such as a kitchen? | **In part** | With the image engine and a key from Google, as [one picture](manual/general-image-editing.md#one-picture-by-google). All of the photo is new then, the product too: compare it with yours. On your own computer Ask can make the background white, another plain color, or blurred |
| draw more picture around a photo? | **No** | You can [make the photo larger](manual/transform-and-crop.md#more-room-around-the-photo). The new space gets a plain color, or, with Ask, the colors of the photo's edge |
| change my photo without asking me? | **No** | Every result is a draft until you press **Keep**, and **Undo** takes it back |
| send my photo anywhere without asking me? | **No** | [What leaves your device](manual/performance-and-privacy.md#what-leaves-your-device) has the whole list |

Look closely at whatever a model made: small print, logos and edges can be wrong even when the engine says that it is ready.

## Where it runs, and where your work is

| Can it… | Answer | In detail |
| --- | --- | --- |
| run in my browser? | **Yes** | In any recent browser with WebGL2. Only Chrome and Edge can save back into the same file and work with linked folders; other browsers download files and keep copies |
| work without the internet? | **Yes** | After the first visit. A few large parts, such as the one that cuts out products, are [downloaded once](manual/performance-and-privacy.md#offline-and-installing-as-an-app) when you first need them |
| run on a phone? | **In part** | It opens and edits, with the panels folded away. It is made for a large screen and a mouse |
| open very large photos? | **In part** | A photo that the graphics chip cannot hold opens smaller, and a message says so |
| show my projects on another computer? | **No** | Each browser has its own. Move a project as a file. The [version with a sign-in](manual/hosted-access.md) can also back one up; it does not sync |
| keep my work if I clear the browser's data? | **No** | Keep a project file of anything you cannot lose |
| speak other languages? | **No** | The app and Ask are in English |

## Programs and AI agents

A script, an AI app or a coding agent can use the menus of the open editor, work with projects and run recipes:
[Drive the editor from a program](AUTOMATION.md). It gets no more rights than the person at the window, and commands that
delete something or reach outside the editor need that person's yes.
