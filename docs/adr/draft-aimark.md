# ADR draft — A file says when an image model painted a part of the picture

Status: proposed, 25 December 2026, decided by the aimark lane on the owner's instruction that a saved picture says
honestly when AI made a part of it.

An export writes the usual entry, IPTC "Digital Source Type", into the file: `compositeWithTrainedAlgorithmicMedia` when a
part of the picture was painted by an image model, `trainedAlgorithmicMedia` when all of it was. A picture without such a
part gets no entry.

## What counts, and why

1. The entry is about where the pixels come from, so the question is one only: did an image model paint pixels that the
   photo did not have? The paid image service does, and so does the fill model a person can install for the image engine.
2. Looks, curves, crops, frames and recoloring change pixels the photo already has. A camera's own software does the same.
3. Healing, Content-Aware Fill and the engine's own fills copy and blend other pixels of the same photo; no model invents
   anything.
4. A cut-out or a mask may be found by a model, but what stays is the photo. Enlarging sharpens the detail that is there.
5. A mark on every picture that met any kind of model would soon stand on all of them, and then it would tell nobody
   anything.

## Where it lives

- A layer remembers it in one short word, `aiMade: 'all' | 'part'`. Projects store it without a new version: an older
  reader drops the word and shows the same picture. A merge, a copy or a paste carries it on; deleting the layer ends it.
- The file is asked what it shows at the moment it is written. A hidden layer does not count.
- One switch on this device, on by default, holds for every way to write a file. It is apart from the author fields.

## What it does not say

- The entry is one of two fixed addresses. No prompt, name, path or service can get into it, and nothing is sent anywhere.
- PNG, JPEG, WebP, TIFF, PDF and Photoshop files carry it. AVIF is written whole by the browser, BMP has no place for it,
  and OpenRaster and SVG go out without it; the export window says so for AVIF and BMP.
- An entry already in a file that is opened is not read. It goes the way of the camera's fields, as before.
