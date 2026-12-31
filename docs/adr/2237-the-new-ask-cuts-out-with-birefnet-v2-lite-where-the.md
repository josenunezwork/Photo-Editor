# ADR 2237 — The new Ask cuts out with BiRefNet V2 lite where the graphics card runs it; the finder of before stays the fallback

Decided by the lane `birefcut`, 30 December 2026, on the owner's page of that day.

**Before.** Ask cut things out with IS-Net (176 MB, LiteRT). On 80 practice photos it got 39 right, 13 wrong without knowing it,
and refused 28.

**Now.** Where the page has WebGPU and a WebAssembly that can wait (JSPI), and the computer has 8 GB of memory or more, the same
offer brings BiRefNet V2 lite, once, in the person's press. In one photo IS-Net is asked again where the new one is refused, before
an edge is traced by hand or a picture is paid; so a new person gets both (338 MB), and who has IS-Net already is asked once, by a
wish that needs a cut, for the new one alone (162 MB); Not Now is kept (`gimpshop.strongCutterDeclined.v1`) and IS-Net goes on. Nothing is fetched on a yes from before. Everywhere
else, and when the new one fails here, IS-Net does the work as before. The older on-device tools keep IS-Net.

**Why not LiteRT.** The two published conversions do not run: one gives nonsense on the graphics card and does not start on the
processor, the other uses tensors of five dimensions, which its WebGPU part refuses. So the author's own ONNX file runs on ONNX
Runtime Web, in one worker of its own. The full-precision file, for in half precision 2 of 13 masks came out different. On the
author's three saved answers it is at most 1 of 255 grays apart. A disc is found at each start; who gets that wrong is not used.

**What the page may reach now.** Two more exact addresses: the model's file at one revision on Hugging Face, and the runtime's
WebAssembly file at one version on jsDelivr. Both are checked by length and SHA-256 and kept on the device. No script right is
new. The 18 MB file is not in the build (`scripts/onnx-runtime-file.ts`).

**Also tried, on the same 80 photos.** The new one alone: 51 right, 12 wrong, 17 refused. IS-Net first and the new one where it
refused: 51, 17, 12. The measure of each cut choosing: 54, 14, 12, with every photo cut twice. The new one first and IS-Net where it refused: 54, 14, 12
as well, with a second cut only where it is needed. That is what was built.

**Fresh wishes, from start to end, marked blind.** The new one alone, 24 wishes: 15 right before, 17 after, but three were lost, all
where it refused and the edge was traced by hand. With IS-Net behind it, 24 other wishes: 13 right before, 18 after, none lost;
wrong ones called done 9 before, 5 after. Two of those five were refused before.

**Memory.** As the runtime comes, a run holds 5 GB of graphics memory, and the next one can come on top while the card lags behind.
So its buffers are given back as soon as they are free (`storageBufferCacheMode: 'lazyRelease'`), only 4 steps wait on the card at
a time instead of 16 (`maxNumPendingDispatches`), and a set cuts three photos at once, as with IS-Net. The cuts stay the same.
Each time the stronger one is asked, IS-Net gives its memory back if it lies idle after other work of the page. A set of 20 photos in the Mac app then holds 6.8 GB
at the most, all processes of the app together, and 6.3 GB while it cuts; with IS-Net alone it is 6.8 GB as well.

**Weak.** Things of one kind that lie against each other are still cut as one. White on white can lose a border. The backbone of
the model is under Meta's DINOv3 licence. A set does not ask IS-Net again for a photo the new one refused. Two windows hold the
model twice.
