# ADR 2336 — The result of the Python desk lies on the photo as a draft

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
- **A result stays with the desk** until the window lets go of it, at Keep and when it is thrown away. A read that fails is tried three times more. After that the card has a button that brings what was made, without a new wish.
- **A wish that ended while no window followed it,** and what one had made before it broke off, is offered by the card at the next opening of Ask. The desk clears no finished result by itself.
- **Only folders that the desk made** are ever cleared, by their names and by what lies in them. Of a job that is over only the result itself stays. What a failed hand-in, a crash or a full disk left goes at the next start of the app. Where no last row names the result, all tries stay until the window lets go of the job.
- **Room is asked for before Send,** not midway: half a gigabyte and 28 bytes for each pixel of the photo.
- **Stop brings nothing by itself,** also where the work came to its end in the same moment. What was finished is offered by a button.
- The card takes one event after its end, `did anew`, because what it says about such a result can change until Keep.

## Consequences

- A photo with 16 bits for each color keeps its layers, and what is new on it has 8. The card says so.
- Chosen files and marked parts are refused with a sentence until the desk takes them. 64 megapixels are the most.
- At the worst a wish for a photo of 50 megapixels had 1.3 GB in its folder: the photo three times and the result four times. Two of the photo's and two of the result's are copies that share their room on the disk, and after the end about 170 MB stay, until Keep.
