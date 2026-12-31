# ADR 2295 — A look run makes the photos likely to come out first

Decided by a lane in the night to 29 December 2026, read again and joined on 31 December 2026 without its smaller frame (below).

**Why.** A run took its photos in the order of the folder. In a mixed folder of 300 the first minutes went to photos that ended as questions, and after four minutes
eight finished results were there.

**What may now happen.**
- A look run that a person starts takes its photos in the order of `likelyFirstOrder`: a few plain, light and large enough ones that differ most from each other, then the
  other such ones, then the rest as they were. The order is read on this device from the small pictures that the project already has. If that fails, the old order holds.
- The first samples of a set of 24 or more come from the same order, and the three small pictures of the suggestion are spread over the set.
- While a run goes, finished results stand first, and the status line counts the held ones. **Needs you** comes when the run ends, because its buttons refuse until
  then. Photos that an earlier run held keep their list.

**What still may not happen.**
- No photo is left out or made twice: the run covers the same photos as before.
- Nothing is kept without the person's press, and nothing leaves the device.
- The command line, scheduled runs and watched folders keep their order.

**What was left out.** The lane also made the suggested size of a mixed set smaller, so that fewer photos are held. On today's code that gave 1135 × 1419 pixels, tightly
framed, for a set with 100 photos of 4000 pixels. The order alone brings nearly all of the gain, so the size stays as it was.

**What was measured.** 300 mixed photos (40 pictures and crops of them), one press, a development build, one run each on 31 December: without the order 8 results were ready after
240 seconds, with it 12 after 117 seconds. With 100 photos, run to the end, both ways gave the same 24 finished and 76 held, the twelfth after 62 and 64 seconds.

**Not proven.** How it goes with a real folder of one shop, and in the Mac app. The gain is in large mixed folders; a small one shows none.
