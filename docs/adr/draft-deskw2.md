# The result of the Python desk lies on the photo as a draft

Status: draft
Date: 2027-01-01

## Context

The Python desk of the Mac app gets a photo and hands back a picture. The person's photo may be 50 megapixels, have parts that can be seen through, and be changed, covered by another photo or closed while the desk works.

## Decision

- **What goes** are the numbers of the whole picture as it is seen, read in pieces so that the window goes on, and never the person's file.
- **What comes back** is read by the app's own PNG reader in a worker, number by number. A screen's decoder would mix half-clear pixels with their alpha and round them.
- **Same size:** only the pixels that changed lie on the photo, as one layer. A picture that is clearer somewhere than the photo cannot lie on it like that, so it comes whole; so does one of another size. The person's own layers are then hidden, and none of them is changed.
- **It is a draft** until Keep. Keep is one step of History and one Undo takes all of it away. A picture that is the same as the photo is said, and there is nothing to keep.
- **The photo went on meanwhile:** the result lies on it as it is now, and the card says so. With another photo in front it waits. Where its photo is closed, or a mask in it is made for the old size, it is a file.
- **Stop brings nothing,** also where the work came to its end in the same moment.
- The card takes one event after its end, `did anew`, because what it says about such a result can change until Keep.

## Consequences

- A photo with 16 bits for each color keeps its layers, and what is new on it has 8. The card says so.
- Chosen files and marked parts are refused with a sentence until the desk takes them. 64 megapixels are the most.
