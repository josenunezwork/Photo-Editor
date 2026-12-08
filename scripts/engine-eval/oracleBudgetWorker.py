"""Evaluation-only observation around the offline worker's measured removal program."""
import io
import json
import sys

import bootstrap
import numpy as np
from scipy import ndimage


def cast(glyph, model):
    dy, dx, sigma, strength, spread, _ = model
    shifted = ndimage.shift(glyph.astype(np.float32), (dy, dx), order=1,
                            mode="constant", prefilter=False)
    blurred = ndimage.gaussian_filter(shifted, sigma, mode="constant")
    return strength * np.power(blurred.clip(0, 1), spread)


def instrument(namespace, params, trace):
    edit = namespace["edit"]
    if params is not None:
        def occluder(*args, **kwargs):
            trace["opacityClassSubstitutions"] += 1
            return params["opaque"]

        namespace["_removal_has_occluder"] = occluder

    if params is not None and not params["opaque"]:
        for name in ("_uot_fit_overlay_across_strokes", "_uot_estimate_overlay", "_uot_fit_overlay_at_boundary"):
            def substitute(rgb, seed, *args, **kwargs):
                trace["inkFitCalls"] += 1
                # Keep stroke detection and its minimum support. A supplied coefficient
                # has no fit residual or sample-span requirement, both of which certify
                # an estimated coefficient. These values are admission sentinels only.
                if int(seed.sum()) < 16:
                    return None
                trace["inkSubstitutions"] += 1
                return {"alpha": params["opacity"], "overlay": np.asarray(params["colour"], dtype=np.float32),
                        "fitMae": 0.0, "pairs": 12, "pairedSurfaceSpan": 25,
                        "hasOpacityAnchor": True, "isTranslucent": 1}

            namespace[name] = substitute

        if params["singleCast"]:
            original_fit = namespace["_uot_fit_drop_shadow"]
            original_unmix = namespace["unmix_overlay_text"]
            in_unmix = False
            first_fit = True
            model = params["shadow"]

            def unmix(*args, **kwargs):
                nonlocal in_unmix, first_fit
                in_unmix, first_fit = True, True
                try:
                    return original_unmix(*args, **kwargs)
                finally:
                    in_unmix = False

            # Extra keywords (the worker's fit cache) pass through to the real fit and are unused by the supplied one.
            def fit(luma, strokes, *, directional=False, **options):
                nonlocal first_fit
                if in_unmix and not first_fit:
                    return original_fit(luma, strokes, directional=directional, **options)
                first_fit = False
                trace["castSubstitutions"] += 1
                if model is None or not strokes.any():
                    return None
                dist = ndimage.distance_transform_edt(~strokes)
                median = ndimage.median_filter(luma, size=3)
                span = ndimage.maximum_filter(median, size=7) - ndimage.minimum_filter(median, size=7)
                clear = (dist >= 25) & (span <= 8) & (median >= 36)
                if not clear.any():
                    return None
                reference, _ = namespace["_uot_shadow_reference"](luma, median, clear, (dist > 0) & (dist <= 29))
                return cast(strokes, model), reference

            def fit_detail(luma, glyph, distance):
                trace["detailCastSubstitutions"] += 1
                return None if model is None else (cast(glyph, model), np.float32(model[-1]))

            namespace.update(_uot_fit_drop_shadow=fit, _uot_fit_dark_shadow=fit_detail, unmix_overlay_text=unmix)

    refine = namespace["refine_overlay_residue"]
    before = None

    def observe(base, source, permission, *args, **kwargs):
        nonlocal before
        trace["refinements"] += 1
        if before is not None:
            raise ValueError("Multiple refinements need separate acceptance checkpoints.")
        before = source.copy()
        before[permission, :3] = base[permission, :3]
        return refine(base, source, permission, *args, **kwargs)

    def measured(images, context):
        result = edit(images, context)
        if before is not None:
            if result["measurements"]["removalMethod"] != 2:
                raise ValueError("A refinement did not return a measured unmix result.")
            trace["before"] = bootstrap.outcome({**result, "pixels": before}, images["source"])
        return result

    namespace.update(edit=measured, refine_overlay_residue=observe)


def run():
    stream = sys.stdin
    for line in stream:
        request = json.loads(line)
        observation = request.pop("oracleBudget", None)
        trace = None
        if observation is not None:
            trace = dict.fromkeys(("inkFitCalls", "inkSubstitutions", "castSubstitutions",
                                   "detailCastSubstitutions", "refinements", "opacityClassSubstitutions"), 0)
            trace["measuredCalls"] = 1

            def observe_program(compiled, namespace, locals_):
                exec(compiled, namespace, locals_)
                instrument(namespace, observation["parameters"], trace)

            bootstrap.exec = observe_program
        sys.stdin = io.StringIO(json.dumps(request))
        try:
            result = bootstrap.main()
        except ValueError as error:
            result = bootstrap.diagnostic(error, "runtime", "")
        finally:
            if observation is not None:
                del bootstrap.exec
        print(json.dumps({"oracleTrace": trace, **result}), flush=True)


if __name__ == "__main__":
    run()
