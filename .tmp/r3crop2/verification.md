# Selective crop qualification

The product revision is `515a8eca4`. The lane merged main at `0b7280041`. The subsequent conflict-marker notice did not affect this branch. The source and script scan returned no conflict markers. The main repair at `eacd3cdfb` differs from the tested main only in the bundle baseline and the editor-source fixture pin.

## Development photos

The crop receipt covers 15 square outputs and the two original-ratio reproductions. Five source photos have more than 12 MP. The square shoe crop needed an explicit padding opt-in in the fixture because the annotated pair is wider than the height of the source. Every request kept the requested subject and margin. The saved S28 source reached the crop path through an offline planner reply.

The geometry moved in three renders where the earlier window split a grounded mark. Two moved outside a mark and one included the whole mark. Across 17 renders the atlas supplied 22 grounded-mark observations. No observed marks were split after the change. `planSelectiveCrop` and `renderSelectiveCrop` handled all 17 renders. The backdrop sampler handled four padded cases at preview and Keep.

Across 16 unit-scale renders, 105,568,448 retained source pixels matched byte-for-byte. The first backdrop pass removed the solid-colour border but produced bands in the wide square bottle padding. Smoothing only the slopes and tapering their continuation removed those bands in the square overview. I checked 16 native-pixel strips across the four bottle joins. Mean absolute per-channel jumps on the left, right, top and bottom changed from 5.172, 4.183, 1.876 and 15.736 to 0.772, 0.902, 1.180 and 1.065. The square bottle preview and Keep took 1.190 s and 1.687 s on the shared host.

The parcel door's original 1200 × 1500 crop now ends at source row 922 instead of 1000, above the grounded logo. Chromium at 1440 × 900 showed the whole door, preview left History empty, Keep added one entry and Cmd+Z restored the original document. The parcel raster digest matched before and after the final slope adjustment.

## Exact controls

Landing identity compared the final candidate against `0b7280041` on 52 rehearsal, 28 physics and 14 saved removal cases. All 94 pixel results and the native `v2-native-3` Keep matched. There were zero unexpected differences in 464.58 s. The removal bank never enters selective crop and is the control for unrelated behavior. The development renders and 13 directly run crop tests exercise the changed path.

Typecheck passed on Node 24.20.0. The first full folder run passed 2,556 tests with one packing failure. The final full run passed 2,555 of 2,558 tests. Both ran the entire engine runtime and image worker folders. The final runtime total was 561 passes across 41 files. The worker total was 1,875 passes and three failures across 146 files. Six additional files passed 119 tests.

The packing guard added zero worker-program characters for this change. The sole repeatable packing failure had 1,479 characters of remaining capacity against the required 1,500, reproduced in isolated runs on both revisions. The final full run additionally crossed the 30 s native Keep test timeout and the 3 s local critic performance limit.

The isolated `service.layerProgram.process.test.ts` run passed 36/36 on main. On the branch, the user-masked case from the full-run timeout passed in 17.51 s. A different case, the 15.9 MP whole-photo adjustment followed by a mocked generative patch, exceeded 30 s in the standalone run after passing in 23.24 s in the full run. The latter case uses no reframe. Both cases passed on the branch across the two runs. The only recorded failures were timeouts and the elapsed comparison ran at different times on the shared host.

The isolated `localCritic.test.ts` run passed 26/26 on main and 25/26 on the branch. The branch measured 3.270 s against the 3.000 s performance assertion after the same code measured 4.201 s in the full rerun. The earlier full branch run passed this file. The pixel assertions passed. Comparing the TypeScript-emitted runtime imports showed zero changes among the test's 31 local runtime files and the unchanged Vitest config and setup dependencies. This is a wall-clock test failure on identical code, with no controlled throughput result claimed.

No paid calls were made and only development photo paths were opened. Build, pins, and release qualification belong to the integrator under the lane brief. Shared test slot delays extended the run beyond the approximate lane timebox.
