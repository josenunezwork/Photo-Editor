"""Deterministic cohort fixtures with known substrate and touching product print."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

from cohortMask import accept_raster, mask_at, register_mask, ring_fill_has_uniform_surround
from cohortText import digest, safe
from cohortTextPhotoFit import IDENTITY, edge_profile, evaluate_photo, prepare_photo_prior, work_chip
from cohortTextModel import (
    Placement, TextModel, alignment_taps, cast_shadow, evaluate_and_render, fit_model, model_planes,
    raster_coefficients, register,
)


def fixture():
    size = (260, 230)
    matte = Image.new("L", size)
    draw = ImageDraw.Draw(matte)
    draw.rounded_rectangle((45, 53, 80, 164), radius=4, fill=255)
    draw.rectangle((80, 53, 121, 75), fill=255)
    draw.rectangle((80, 142, 121, 164), fill=255)
    draw.rounded_rectangle((154, 48, 194, 175), radius=7, fill=255)
    draw.rectangle((195, 48, 220, 73), fill=255)
    glyph = ndimage.gaussian_filter(np.asarray(matte, dtype=np.float32) / 255, .8)
    colour = np.array([207, 66, 47])
    opacity = .62
    shadow = np.array([4, -3, 3, .62, .73])
    return glyph, colour, opacity, shadow


def plant(photo, glyph, colour, opacity, cast):
    ink = (glyph * opacity)[..., None]
    shadow = (cast * (1 - glyph))[..., None]
    rgb = np.rint(photo * (1 - shadow) * (1 - ink) + colour * ink).clip(0, 255).astype(np.uint8)
    return np.dstack((rgb, np.full(glyph.shape, 255, dtype=np.uint8)))


class CohortTest(unittest.TestCase):
    def test_ring_fill_requires_continuous_opaque_surround(self):
        source = np.full((96, 96, 4), 255, dtype=np.uint8)
        support = np.zeros((96, 96), dtype=bool)
        support[32:64, 32:64] = True
        self.assertTrue(ring_fill_has_uniform_surround(source, support))
        # A distant seam leaves the immediate support ring uniform.
        source[:18, :, :3] = 64
        self.assertTrue(ring_fill_has_uniform_surround(source, support))
        # A single dark product detail at the boundary must survive the percentile test.
        source[31, 47, :3] = 64
        self.assertFalse(ring_fill_has_uniform_surround(source, support))
        source[31, 47] = [255, 255, 255, 0]
        self.assertFalse(ring_fill_has_uniform_surround(source, support))

    def test_estimates_joint_parameters_and_native_footprint(self):
        glyph, colour, opacity, shadow = fixture()
        cast = cast_shadow(glyph, shadow)
        photos = []
        for index, tone in enumerate(np.linspace(25, 243, 12)):
            photo = np.full((*glyph.shape, 3), tone, dtype=np.float32)
            # Product print touches the top stroke, and its position varies between independent photos.
            x = 45 + 6 * index
            photo[27:53, x:x + 4] = colour
            # Shared hardware at a fixed spot is lower contrast than this cohort's artwork.
            photo[185:200, 160:180] = tone + np.array([17, 0, 0])
            photos.append(plant(photo, glyph, colour, opacity, cast)[..., :3])
        fit = fit_model(np.stack(photos))
        self.assertLess(abs(fit.opacity - opacity), .07)
        np.testing.assert_allclose(fit.colour, colour, atol=12)
        np.testing.assert_allclose(fit.shadow[:3], shadow[:3], atol=2.5)
        np.testing.assert_allclose(fit.shadow[3:], shadow[3:], atol=.20)
        self.assertGreater(fit.uncertainty["diverseCorePixels"], 50)
        self.assertEqual(np.count_nonzero(fit.glyph[28:47]), 0)
        self.assertEqual(np.count_nonzero(fit.glyph[185:200, 160:180]), 0)
        self.assertGreater(fit.uncertainty["refinedCoveragePixels"], 500)

        entered = 0
        photo_fits = 0
        native_prior = prepare_photo_prior(fit, model_planes(fit))
        for scale in (1., 14.1):
            placement = Placement(15.2, 13.7, scale)
            h, w = (int(n * scale + 40) for n in glyph.shape)
            if scale > 1:
                self.assertGreaterEqual(h * w, 12_000_000)
            truth = np.full((h, w, 3), [125, 116, 124], dtype=np.uint8)
            true_box, true_ink, true_cover = raster_coefficients((glyph, cast), placement, truth.shape, opacity)
            model_planes_fit = model_planes(fit)
            box, fitted_ink, fitted_cover = raster_coefficients(model_planes_fit, placement, truth.shape, fit.opacity)
            write_mask = np.zeros((h, w), dtype=bool)
            x0, y0, x1, y1 = box
            write_mask[y0:y1, x0:x1] = (fitted_ink > 0) | (fitted_cover > 0)
            edge_x = round(placement.x + 60 * scale)
            tx0, ty0, _, _ = true_box
            column = (true_ink > 0) | (true_cover > 0)
            edge_y = ty0 + np.flatnonzero(column[:, edge_x - tx0])[0]
            truth[edge_y - 4:edge_y, edge_x] = colour
            neighbour = (slice(edge_y - 4, edge_y), edge_x)
            marked = np.dstack((truth, np.full((h, w), 255, dtype=np.uint8)))
            x0, y0, x1, y1 = true_box
            marked[y0:y1, x0:x1, :3] = np.rint(
                truth[y0:y1, x0:x1] * ((1 - true_ink) * (1 - true_cover))[..., None]
                + true_ink[..., None] * colour,
            ).clip(0, 255).astype(np.uint8)

            initial = Placement(placement.x + 2, placement.y - 1, scale * 1.005)
            found, score = register(marked, initial, alignment_taps(fit.glyph))
            self.assertGreater(score, .85)
            self.assertAlmostEqual(found.scale, scale, delta=.015 * scale)
            rendered, _, stats = evaluate_and_render(marked, fit, model_planes_fit, placement)
            self.assertIsNone(stats["reason"], stats)
            entered += stats["enteredInversion"]
            np.testing.assert_array_equal(rendered[~write_mask], marked[~write_mask])
            np.testing.assert_array_equal(rendered[neighbour], marked[neighbour])
            self.assertLess(np.abs(rendered[..., :3][write_mask].astype(float) - truth[write_mask]).mean(), 9.)

            fixed, native_matte, native_stats = evaluate_photo(marked, fit, native_prior, found)
            photo_fits += native_stats["enteredPhotoFit"]
            self.assertIsNotNone(fixed, native_stats)
            self.assertTrue(native_stats["enteredInversion"])
            (fx0, fy0, fx1, fy1), local_mask = native_matte
            exterior = np.ones(marked.shape[:2], dtype=bool)
            exterior[fy0:fy1, fx0:fx1] = ~local_mask
            np.testing.assert_array_equal(fixed[exterior], marked[exterior])
            np.testing.assert_array_equal(fixed[neighbour], marked[neighbour])
        self.assertEqual(entered, 2)
        self.assertEqual(photo_fits, 2)

    def test_refuses_degenerate_fit_and_incorrect_draft(self):
        glyph, colour, opacity, shadow = fixture()
        photo = np.full((*glyph.shape, 3), 218, dtype=np.uint8)
        marked = plant(photo, glyph, colour, opacity, cast_shadow(glyph, shadow))
        with self.assertRaisesRegex(ValueError, "insufficient-substrate-variation"):
            fit_model(np.stack([marked[..., :3]] * 8))

        wrong = marked.copy()
        wrong[..., :3] = (wrong[..., :3] - (glyph * 15).astype(np.uint8)[..., None])
        model = TextModel(glyph, colour, opacity, shadow, {})
        output, _, stats = evaluate_and_render(wrong, model, model_planes(model), Placement(0, 0))
        self.assertIsNone(output)
        self.assertTrue(stats["enteredInversion"])
        self.assertEqual(stats["reason"], "visible-core-ghost")

    def test_preserves_red_print_inside_the_predicted_weak_fringe(self):
        glyph, colour, opacity, _ = fixture()
        model = TextModel(glyph, colour, opacity, np.array([0., 0., 1., 0., 1.]), {})
        y, x = np.where((glyph * opacity > .025) & (glyph * opacity < .065))
        y, x = y[:8], x[:8]
        self.assertEqual(len(y), 8)
        real_glyph = glyph.copy()
        real_glyph[y, x] = 0
        clean = np.full((*glyph.shape, 3), [197, 180, 184], dtype=np.uint8)
        clean[y, x] = colour
        marked = plant(clean, real_glyph, colour, opacity, np.zeros_like(glyph))
        prior = prepare_photo_prior(model, model_planes(model))
        result, _, stats = evaluate_photo(marked, model, prior, Placement(0, 0))
        self.assertTrue(stats["enteredPhotoFit"])
        self.assertTrue(stats["enteredInversion"])
        self.assertIsNotNone(result, stats)
        self.assertEqual(stats["inkColouredFringePixelsPreserved"], len(y))
        np.testing.assert_array_equal(result[y, x], marked[y, x])

    def test_cohort_mask_abstains_without_registered_artwork_and_checks_the_actual_draft(self):
        glyph, colour, opacity, shadow = fixture()
        model = TextModel(glyph, colour, opacity, shadow, {})
        prior = prepare_photo_prior(model, model_planes(model))
        clean = np.full((*glyph.shape, 3), [201, 186, 178], dtype=np.uint8)
        source = plant(clean, glyph, colour, opacity, cast_shadow(glyph, shadow))
        original = plant(clean, glyph, colour, 0, np.zeros_like(glyph))
        nominal = Placement(0, 0)
        absent, _, absent_stats = register_mask(original, model, prior, nominal)
        self.assertIsNone(absent)
        self.assertEqual(absent_stats["reason"], "poor-cohort-registration")
        self.assertFalse(absent_stats["enteredOpticsFit"])
        found, _, stats = register_mask(source, model, prior, nominal)
        self.assertIsNotNone(found, stats)
        self.assertTrue(stats["enteredSupport"])
        self.assertTrue(found.ink.any())
        self.assertTrue(found.shadow.any())
        self.assertFalse(accept_raster(source, source, prior, found.placement)[0])
        self.assertTrue(accept_raster(source, original, prior, found.placement)[0])

    def test_ink_observation_does_not_grant_write_permission(self):
        glyph, colour, opacity, shadow = fixture()
        model = TextModel(glyph, colour, opacity, shadow, {})
        prior = prepare_photo_prior(model, model_planes(model))
        source = np.full((*glyph.shape, 4), 255, dtype=np.uint8)
        source[glyph > .99, :3] = colour
        source[61:65, 53:57, 3] = 113
        control = mask_at(source, model, prior, Placement(0, 0), IDENTITY)
        observed = mask_at(source, model, prior, Placement(0, 0), IDENTITY, observe_ink=True)
        self.assertIsNone(control.ink_evidence)
        np.testing.assert_array_equal(control.support, observed.support)
        np.testing.assert_array_equal(control.protected, observed.protected)
        self.assertGreater(np.count_nonzero(observed.protected & observed.ink_evidence), 100)
        self.assertFalse(np.any(observed.support & observed.protected))
        x0, y0, x1, y1 = observed.box
        self.assertFalse(np.any(observed.ink_evidence & (source[y0:y1, x0:x1, 3] != 255)))

    def test_double_rim_profile_detects_a_dark_and_light_pair(self):
        coverage = np.repeat([.05, .20, .55, .9, .99], 30)
        reference = np.full((len(coverage), 3), 145.)
        residue = np.zeros_like(reference)
        residue[:, 0] = np.repeat([0., 3., 0., -3., 0.], 30)
        self.assertEqual(np.median(residue[:, 0]), 0.)
        self.assertEqual(edge_profile(coverage, reference, residue), {
            "luma": 6., "redChroma": 0., "blueChroma": 0.,
        })

    def test_photo_fit_reads_exact_native_samples_after_small_scale_change(self):
        image = np.random.default_rng(16).integers(0, 256, size=(40, 40, 4), dtype=np.uint8)
        chip, local = work_chip(image, Placement(2.3, 3.4, 1.005), (30, 30))
        self.assertEqual(local.scale, 1.005)
        np.testing.assert_array_equal(chip, image[3:3 + chip.shape[0], 2:2 + chip.shape[1], :3])

    def test_fits_shift_blur_and_opacity_on_independent_raster(self):
        glyph, colour, opacity, shadow = fixture()
        model = TextModel(glyph, colour, opacity, shadow, {})
        clean = np.full((*glyph.shape, 3), [187, 165, 179], dtype=np.uint8)
        shifted = ndimage.shift(ndimage.gaussian_filter(glyph, .85), (-.45, .61), order=1)
        actual_shadow = cast_shadow(shifted, shadow)
        marked = plant(clean, shifted, colour, opacity * .90, actual_shadow)
        prior = prepare_photo_prior(model, model_planes(model))
        result, _, stats = evaluate_photo(marked, model, prior, Placement(0, 0))
        self.assertIsNotNone(result, stats)
        self.assertEqual(stats["fitSelection"], "per-photo")
        self.assertGreater(stats["fitParameters"]["dx"], .20)
        self.assertLess(stats["fitParameters"]["dy"], -.15)
        self.assertLess(stats["fitParameters"]["opacityFactor"], .95)
        self.assertLess(stats["fittedLoss"], .5 * stats["fixedLoss"])
        error = np.abs(result[..., :3].astype(float) - clean)
        self.assertLess(error[shifted > .08].mean(), 4.)

    def test_abstains_when_letter_core_cannot_be_explained_by_the_cohort(self):
        glyph, colour, opacity, shadow = fixture()
        model = TextModel(glyph, colour, opacity, shadow, {})
        clean = np.full((*glyph.shape, 3), [207, 197, 189], dtype=np.uint8)
        marked = plant(clean, glyph, colour + [0, -21, 52], opacity, cast_shadow(glyph, shadow))
        prior = prepare_photo_prior(model, model_planes(model))
        result, _, stats = evaluate_photo(marked, model, prior, Placement(0, 0))
        self.assertIsNone(result, stats)
        self.assertTrue(stats["enteredPhotoFit"])
        self.assertEqual(stats["reason"], "visible-letter-residual")

    def test_raw_and_resolved_reserved_paths_are_rejected(self):
        with tempfile.TemporaryDirectory(dir=".tmp") as tmp:
            root = Path(tmp)
            target = root / "mock-heldout.txt"
            alias = root / "alias"
            alias.symlink_to(target.absolute())
            for path in (target, alias):
                with self.assertRaisesRegex(ValueError, "refuses reserved"):
                    safe(path, exists=False)


def prepare(path):
    base = safe(path)
    source = base / "input"
    source.mkdir()
    glyph, colour, opacity, shadow = fixture()
    cast = cast_shadow(glyph, shadow)
    rows = []
    for index, tone in enumerate([44, 74, 111, 146, 180, 240, 197]):
        photo = np.full((*glyph.shape, 3), tone, dtype=np.uint8)
        scale, dx, dy = {4: (.83, 18, 21), 5: (1.1, -11, -9)}.get(index, (1., 0., 0.))
        marks = {"example-text": {"box": [(37 * scale + dx) / 260, (41 * scale + dy) / 230,
                                          (229 * scale + dx) / 260, (184 * scale + dy) / 230]}}
        if index < 6:
            moved = [ndimage.affine_transform(plane, np.eye(2) / scale, (-dy / scale, -dx / scale),
                                               order=1, prefilter=False) for plane in (glyph, cast)]
            photo = plant(photo, moved[0], colour, opacity, moved[1])
        else:
            marks = {}
        file = source / f"sample-{index}.png"
        Image.fromarray(photo).save(file)
        rows.append({"sourceName": file.name, "sha256": digest(file.read_bytes()), "marks": marks,
                     "pixelSize": [260, 230], "productHandles": [f"colour-{index}"]})
    (base / "census.json").write_text(json.dumps(rows))


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--prepare":
        prepare(sys.argv[2])
    else:
        unittest.main()
