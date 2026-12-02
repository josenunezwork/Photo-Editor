"""Tests for periodic door-lattice and donor-clone hardware inventory guard."""

from __future__ import annotations

import os
from pathlib import Path
import sys
import unittest

import numpy as np

CATALOGUE_DIR = Path(__file__).resolve().parent
ENGINE_EVAL_DIR = CATALOGUE_DIR.parent / "engine-eval"
for _path in (str(CATALOGUE_DIR), str(ENGINE_EVAL_DIR)):
    if _path not in sys.path:
        sys.path.insert(0, _path)

from damageRepairTruthBank import DEFAULT_PHOTO_ROOT, cases as damage_cases
from hardwareInventoryGuard import (
    _fft_masked_zncc_best_match,
    _fft_zncc_best_match,
    audit_hardware_inventory,
    fit_periodic_hardware_lattice,
    repair_hardware_inventory,
)

PHOTO_ROOT = Path(os.environ.get("DAMAGE_REPAIR_PHOTO_ROOT", DEFAULT_PHOTO_ROOT))


class TestHardwareInventoryGuard(unittest.TestCase):
    def test_clone_search_does_not_amplify_a_faint_donor_pattern(self):
        template = np.random.default_rng(42).integers(-30, 31, size=(8, 12)).astype(np.float64)
        image = np.full((48, 64), 130.0)
        image[1:9, 1:13] += template * 0.03
        excluded = (26, 14, 38, 22)
        for score, _ in (
            _fft_zncc_best_match(image, template, excluded),
            _fft_masked_zncc_best_match(image, template, np.ones_like(template), excluded),
        ):
            self.assertLess(score, 0.78)
        image[29:37, 47:59] += template
        score, donor = _fft_masked_zncc_best_match(image, template, np.ones_like(template), excluded)
        self.assertAlmostEqual(score, 1.0)
        self.assertEqual(donor, (47, 29, 59, 37))

    def test_periodic_lattice_detects_missing_and_extra_sites_and_abstains_on_non_grid_scenes(self):
        # 3x4 regular mailbox door grid (dx=60, dy=48), missing site (140, 126) inside authorized_mask.
        clean_sites = [
            (20.0 + c * 60.0, 30.0 + r * 48.0)
            for r in range(3)
            for c in range(4)
            if not (r == 2 and c == 2)
        ]
        auth = np.zeros((200, 260), dtype=bool)
        auth[100:160, 110:175] = True

        # Missing hardware at (140, 126) plus an off-lattice duplicate at (158, 144).
        lattice_missing = fit_periodic_hardware_lattice(
            clean_sites,
            authorized_mask=auth,
            candidate_centroids=[(158.0, 144.0)],
        )
        self.assertTrue(lattice_missing.fitted)
        self.assertAlmostEqual(lattice_missing.dx_col, 60.0, delta=1.0)
        self.assertAlmostEqual(lattice_missing.dy_row, 48.0, delta=1.0)
        self.assertLess(lattice_missing.residual_px, 1.0)
        self.assertEqual(len(lattice_missing.missing_sites), 1)
        self.assertEqual(len(lattice_missing.extra_sites), 1)

        # Restoring the true site (140, 126) and removing the off-lattice duplicate clears the lattice.
        lattice_clean = fit_periodic_hardware_lattice(
            clean_sites,
            authorized_mask=auth,
            candidate_centroids=[(140.0, 126.0)],
        )
        self.assertTrue(lattice_clean.fitted)
        self.assertEqual(len(lattice_clean.missing_sites), 0)
        self.assertEqual(len(lattice_clean.extra_sites), 0)

        # Non-grid / single-door / curved pedestal irregular points must abstain cleanly.
        irregular = [(22.0, 31.0), (97.0, 54.0), (141.0, 119.0), (189.0, 44.0)]
        lattice_irregular = fit_periodic_hardware_lattice(irregular, authorized_mask=auth)
        self.assertFalse(lattice_irregular.fitted)
        self.assertEqual(len(lattice_irregular.missing_sites), 0)

        few = [(20.0, 30.0), (80.0, 30.0)]
        self.assertFalse(fit_periodic_hardware_lattice(few, authorized_mask=auth).fitted)

    def test_guards_and_repairs_all_24_damage_bank_hardware_cases_with_zero_duplicates_and_zero_sham_drift(self):
        hw_cases = []
        sham_cases = []
        for case in damage_cases(PHOTO_ROOT):
            if case.family == "erased-and-duplicated-hardware":
                hw_cases.append(case)
            elif case.family == "clean-sham":
                sham_cases.append(case)
        self.assertEqual(len(hw_cases), 24)
        self.assertEqual(len(sham_cases), 24)

        reached = 0
        adversarial_rejected = 0
        erased_recalled = 0
        dup_detected_before = 0
        dup_remaining_after = 0
        mae_before_all: list[float] = []
        mae_after_all: list[float] = []
        mae_after_fit: list[float] = []
        mae_after_test: list[float] = []

        for case in hw_cases:
            variant = int(case.scene.id.rsplit("-", 1)[1]) - 1 + (6 if case.scene.split == "test" else 0)
            ink_rgb = ((224, 36, 23), (28, 82, 232), (250, 151, 16))[variant % 3]
            repaired, before, after = repair_hardware_inventory(
                case.source,
                case.draft,
                case.authorized,
                ink_rgb=ink_rgb,
                overlay_mask=case.overlay,
                shadow_rgb=(11.0, 11.0, 11.0),
                protected_mask=case.protected,
            )
            reached += before.stats["reached"]
            adversarial_rejected += before.stats["adversarialRejected"]
            self.assertFalse(before.admitted)
            if before.stats["duplicatedCount"] >= 1:
                dup_detected_before += 1
            dup_remaining_after += after.stats["duplicatedCount"]

            # Strict write-scope invariant check.
            changed = np.any(repaired[..., :3] != case.draft[..., :3], axis=-1)
            self.assertEqual(int(np.count_nonzero(changed & ~case.authorized)), 0)
            self.assertEqual(int(np.count_nonzero(changed & case.protected)), 0)
            self.assertEqual(int(np.count_nonzero(repaired[..., 3] != case.draft[..., 3])), 0)

            erased_truth = case.components["erasedStamp"]
            if np.count_nonzero(changed & erased_truth) / max(1, int(erased_truth.sum())) >= 0.80:
                erased_recalled += 1

            mae_before = float(np.mean(np.abs(case.draft[case.defect, :3].astype(np.float32) - case.truth[case.defect, :3])))
            mae_after = float(np.mean(np.abs(repaired[case.defect, :3].astype(np.float32) - case.truth[case.defect, :3])))
            mae_before_all.append(mae_before)
            mae_after_all.append(mae_after)
            if case.scene.split == "fit":
                mae_after_fit.append(mae_after)
            else:
                mae_after_test.append(mae_after)

        sham_rejected = 0
        sham_changed = 0
        for case in sham_cases:
            variant = int(case.scene.id.rsplit("-", 1)[1]) - 1 + (6 if case.scene.split == "test" else 0)
            ink_rgb = ((224, 36, 23), (28, 82, 232), (250, 151, 16))[variant % 3]
            repaired, before, _ = repair_hardware_inventory(
                case.source,
                case.draft,
                case.authorized,
                ink_rgb=ink_rgb,
                overlay_mask=case.overlay,
                shadow_rgb=(11.0, 11.0, 11.0),
                protected_mask=case.protected,
            )
            if not before.admitted:
                sham_rejected += 1
            if not np.array_equal(repaired, case.draft):
                sham_changed += 1

        recall = erased_recalled / len(hw_cases)
        mean_before = float(np.mean(mae_before_all))
        mean_after = float(np.mean(mae_after_all))
        print(
            f"hardwareInventoryGuard damageRepair: reached={reached}, adversarialRejected={adversarial_rejected}, "
            f"erasedRecall={erased_recalled}/{len(hw_cases)} ({recall:.1%}), "
            f"dupBefore={dup_detected_before}/{len(hw_cases)}, dupAfter={dup_remaining_after}, "
            f"defectMae={mean_before:.2f}->{mean_after:.2f} "
            f"(fit={np.mean(mae_after_fit):.2f}, test={np.mean(mae_after_test):.2f}), "
            f"shamChanged={sham_changed}/{len(sham_cases)}, shamRejected={sham_rejected}/{len(sham_cases)}",
        )
        self.assertEqual(reached, 24)
        self.assertEqual(adversarial_rejected, 24)
        self.assertEqual(dup_detected_before, 24)
        self.assertEqual(dup_remaining_after, 0)
        self.assertGreaterEqual(recall, 0.98)
        self.assertLessEqual(mean_after, 4.0)
        self.assertEqual(sham_rejected, 0)
        self.assertEqual(sham_changed, 0)


if __name__ == "__main__":
    unittest.main()
