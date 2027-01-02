"""Each check gives the app's own answer on every case, catches what it is for, and passes what is good. desktop/python/test.sh runs them."""
import json
import os
import re
import sys
import unittest
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[1])]

import cases  # noqa: E402
from cg import check  # noqa: E402
from cg.check import _fill, _pixels, _rest  # noqa: E402

ANSWERS = json.loads((HERE / "answers.json").read_text())
CHECKS = list(dict.fromkeys(one["check"] for one in ANSWERS))
# The same sums added up in another order, some of them held in 32 bits, part by less than this.
CLOSE = 1e-5
# test.sh runs the cases in parts side by side, "2/7" for the third of seven; every case is in just one of them.
PART, PARTS = (int(n) for n in os.environ.get("CHECK_PART", "0/1").split("/"))
assert 0 <= PART < PARTS
MY_GROUPS = set(cases.GROUPS[PART::PARTS])
CASES = {(one[0], one[1]): one for one in cases.all_cases(MY_GROUPS if PARTS > 1 else None)}


def run(name, given, args, is_twin=False):
    """`is_twin`: of `rest` and `fill` only what the app's own checks see; the desk's see more (cg/check/_cleared.py)."""
    of = {key: img if img.ndim == 3 else img / 255 for key, img in given.items()}
    if name == "changed":
        return check.changed(of["before"], of["after"])
    if name == "not_empty":
        return check.not_empty(of["after"], of["before"])
    if name == "unasked":
        return check.unasked(of["before"], of["after"], {"thing": of["thing"]}, **args)
    if name == "color":
        return check.color(of["before"], of["after"], of["mask"], args["asked"], of.get("kept"), args.get("kept_is_rough", False))
    if name == "rest":
        return (_rest if is_twin else check).rest(of["before"], of["after"], of["mask"], of.get("kept"))
    if name == "fill":
        return (_fill if is_twin else check).fill(of["before"], of["after"], of["mask"], of.get("stays"))
    if name == "print_place":
        return check.print_place(of["before"], of["after"], args["corners"], args["at"])
    if name in ("rim", "whole"):
        return getattr(check, name)(of["before"], of["mask"])
    if name == "pasted":
        return check.pasted(of["before"], of["after"])
    if name == "untouched":
        return check.untouched(of["before"], of["after"], of["mask"])
    return getattr(check, name)(of["before"], of["after"], of["mask"], **args)


def differs(one, other):
    return one != other if None in (one, other) else abs(one - other) > CLOSE


def boxes_differ(one, other):
    return (one is None) != (other is None) or (one is not None and any(abs(a - b) > 1e-6 for a, b in zip(one, other)))


SAID = {"another shape": "shape", "smaller than its": "smaller", "one even color": "uneven", "part of the thing is gone": "part gone", "another color or light": "other color", "softer": "softer", "lost its folds": "wiped", "beside the thing": "beside",
        "left at its edge": "old edge", "flat patch": "old patch", "stands on feet": "aside", "cuts it off": "cut off", "changed its color": "color elsewhere"}


def kinds_in(why):
    if why.startswith("The picture has another shape"):
        return ["shape"]
    if why.startswith("Thing "):
        return (["size"] if "%" in why else []) + (["place"] if "another place" in why else []) + (["softer"] if "softer" in why else [])
    return [kind for words, kind in SAID.items() if words in why][:1]


OWN = {"ground": ("shape", "smaller", "uneven", "old edge", "old patch"), "untouched": ("shape", "smaller", "beside")}


def own_faults(name, answer):
    kinds = [kind for it in answer["faults"] for kind in kinds_in(it["why"]) or [it["why"]]]
    return [kind for kind in kinds if name not in OWN or kind in OWN[name]]


def apart(name, answer, got, size):
    """Everything in which the two answers are not the same."""
    out = [] if got.ok == answer["ok"] else [f"ok is {got.ok}, the app says {answer['ok']}"]
    theirs, mine = answer.get("faults", []), got.faults
    if name in ("color", "rest", "print_place"):
        # `kept` is taken out of the app's faults only where they are counted.
        if len(theirs) != len(mine) and answer["ok"] != got.ok or len(mine) > len(theirs):
            out.append(f"{len(mine)} faults, the app has {len(theirs)}")
        for one in mine:
            if not any(it["kind"] == one.kind and not boxes_differ(it["box"], one.box) and not differs(it["strong"], one.strong) and not differs(it["sure"], one.sure) for it in theirs):
                out.append(f"only here: {one}")
        if name == "rest" and differs(answer["pattern"], got.numbers["pattern"]):
            out.append(f"pattern {got.numbers['pattern']}, the app has {answer['pattern']}")
        if "kept" not in CASES[name, answer["name"]][3] and len(theirs) != len(mine):
            out.append(f"{len(mine)} faults, the app has {len(theirs)}: {theirs}")
    elif name == "fill":
        if differs(answer["rough"], got.numbers["rough"]):
            out.append(f"rough {got.numbers['rough']}, the app has {answer['rough']}")
        if differs(answer["strange"], got.numbers["strange"]):
            out.append(f"strange {got.numbers['strange']}, the app has {answer['strange']}")
        by = [n / m for n, m in zip(size, copy_of(size))]
        at = [[min(size[n % 2], max(0, v * by[n % 2])) for n, v in enumerate(it["at"])] for it in theirs]
        if [it["what"] for it in theirs] != [one.kind for one in mine] or any(abs(a - b) > 0.5 for one, want in zip(mine, at) for a, b in zip(one.box, want)):
            out.append(f"{mine}, the app has {theirs}")
    elif name == "rim":
        out += [f"{key} {got.numbers[key]}, the app has {answer[key]}" for key in ("on_edge", "worst", "wavers", "beside") if differs(answer[key], got.numbers[key])]
        if answer["hasHoles"] != bool(got.numbers["holes"]) or answer["isRagged"] != any(one.kind == "ragged" for one in mine):
            out.append(f"{got}, the app has {answer}")
    elif name == "pasted":
        numbers = [re.findall(r"\d+(?= (?:%|pixel))", it["words"])[:1] for it in theirs]
        if [(it["kind"], tuple(it["box"])) for it in theirs] != [(one.kind, one.box) for one in mine] or any(n and n[0] not in one.why for n, one in zip(numbers, mine)):
            out.append(f"{mine}, the app has {theirs}")
    elif name in ("unasked", "ground", "thing", "untouched", "whole"):
        # The app tells all that it holds against a result at once; here each check tells its own part.
        want = own_faults(name, answer)
        if want != [one.kind for one in mine]:
            out.append(f"{[one.kind for one in mine]}, the app has {theirs}")
        for it in theirs:
            for one in mine:
                if it["at"] and one.kind in kinds_in(it["why"]):
                    at = it["at"] if name == "unasked" else [int(np.floor(v * size[n % 2] + 0.5)) for n, v in enumerate(it["at"])]
                    if boxes_differ(at, one.box):
                        out.append(f"{one}, the app has {it}")
                share = re.search(r"(\d+) %", it["why"])
                if share and one.kind == "size" and share[0] not in one.why:
                    out.append(f"{one}, the app has {it}")
        if name == "ground" and (differs(answer["shade"], got.numbers["shade"]) or (answer["ground"] and tuple(answer["ground"]) != got.numbers["color"])):
            out.append(f"{got.numbers}, the app has {answer}")
    return out


def copy_of(size, long=1400):
    by = min(1, long / max(size))
    return [int(np.floor(v * by + 0.5)) for v in size]


class ChecksOfAPicture(unittest.TestCase):
    def test_gives_the_answer_of_the_app(self):
        self.assertGreater(len(ANSWERS), 500)
        mine = [answer for answer in ANSWERS if cases.group_of(answer["name"]) in MY_GROUPS]
        self.assertEqual(len(mine), len(CASES))
        for answer in mine:
            name = answer["check"]
            with self.subTest(check=name, case=answer["name"]):
                _, _, _, given, args = CASES[name, answer["name"]]
                self.assertEqual(cases.print_of(given), answer["print"], "These are not the pictures that the app answered: another decoder read the samples. Write the answers anew, as cases.py says.")
                got = run(name, given, args, is_twin=True)
                size = given.get("after", given["before"]).shape[1::-1]
                expected = answer if name not in OWN else {**answer, "ok": not own_faults(name, answer)}
                self.assertEqual(apart(name, expected, got, size), [])

    def test_catches_what_is_spoiled_and_passes_what_is_good(self):
        for name in CHECKS:
            known = [one for one in CASES.values() if one[0] == name and one[2] is not None]
            if PARTS == 1 or ("other" in MY_GROUPS and name not in ("changed", "not_empty")) or (MY_GROUPS - {"other"} and name in ("changed", "not_empty")):
                self.assertEqual({one[2] for one in known}, {True, False}, name)
            for _, case, good, given, args in known:
                with self.subTest(check=name, case=case):
                    got = run(name, given, args)
                    self.assertIs(got.ok, good, got.why)
                    self.assertTrue(got.why.endswith(".") and (good or got.faults), got.why)

    def test_finds_what_lies_over_a_thing_and_not_a_new_light_or_color(self):
        ys, xs = np.mgrid[:400, :400]
        folds = 120 + 40 * np.sin(xs / 23) + np.random.default_rng(3).integers(-6, 7, (400, 400))
        photo = np.full((400, 400, 4), 225, np.uint8)
        on = (xs - 200) ** 2 + (ys - 200) ** 2 < 130 ** 2
        photo[on, :3] = np.dstack([folds * 1.1, folds, folds * 0.8])[on]
        photo[..., 3], mask = 255, on.astype(np.float32)
        redder = photo.copy()
        redder[on, :3] = (photo[on, :3] * (1, 0.5, 0.5)).astype(np.uint8)
        for side in (60, 20):
            for of, keeps_color in ((photo, True), (redder, False)):
                spoiled = of.copy()
                spoiled[180:180 + side, 180:180 + side, :3] = (255, 0, 255)
                with self.subTest(side=side, keeps_color=keeps_color):
                    self.assertTrue(check.thing(photo, of, mask, keeps_color=keeps_color).ok)
                    said = check.thing(photo, spoiled, mask, keeps_color=keeps_color)
                    self.assertFalse(said.ok)
                    self.assertLess(said.faults[0].box[0], 210)

    def test_a_shine_that_fades_out_and_a_flat_label_that_stayed_lie_over_nothing(self):
        ys, xs = np.mgrid[:400, :400]
        photo = np.full((400, 400, 4), 225, np.uint8)
        photo[40:360, 40:360, :3] = np.random.default_rng(3).integers(90, 110, (320, 320, 1))
        photo[..., 3], mask = 255, np.zeros((400, 400), np.float32)
        mask[40:360, 40:360] = 1
        shine = photo.copy()
        shine[..., :3] = 255 - (255 - photo[..., :3]) * (1 - 0.6 * np.exp(-((xs - 200) ** 2 + (ys - 200) ** 2) / 50 ** 2)[..., None])
        self.assertTrue(check.thing(photo, shine, mask).ok)
        photo[170:230, 150:250, :3] = 250
        red = photo.copy()
        red[40:360, 40:360, :3] = (photo[40:360, 40:360, :3] * (1, 0.4, 0.4)).astype(np.uint8)
        red[170:230, 150:250, :3] = 250
        self.assertTrue(check.thing(photo, red, mask, keeps_color=False).ok)

    def test_a_small_copy_is_made_where_it_is_looked_at_with_the_pixels_of_the_whole_one(self):
        clear = np.random.default_rng(4).integers(0, 256, (613, 907, 4), np.uint8)
        for photo in clear, np.dstack([clear[..., :3], np.full((613, 907), 255, np.uint8)]):
            whole = _pixels.scaled(photo, 300)
            for x0, y0, x1, y1 in (0, 0, 1, 1), (41, 25, 170, 90), (250, 150, 300, 203):
                near, own = _pixels.scaled(photo, 300, (x0, y0, x1, y1)), np.zeros_like(whole)
                own[y0:y1, x0:x1] = whole[y0:y1, x0:x1]
                np.testing.assert_array_equal(near, own)

    def test_alike_matches_all_channels_even_when_strided(self):
        one = np.random.default_rng(5).integers(0, 256, (24, 32, 4), np.uint8)
        other = one.copy()
        other[3, 5, 1] ^= 1
        other[10, 12, 3] ^= 1
        for a, b in ((one, other), (one[2:20, 4:28], other[2:20, 4:28]), (np.asfortranarray(one), np.asfortranarray(other))):
            np.testing.assert_array_equal(_pixels.alike(a, b), (a == b).all(axis=-1))

    def test_refuses_what_is_no_mask_and_no_picture(self):
        photo = cases.Drawn().photo
        with self.assertRaisesRegex(ValueError, "float 0 to 1"):
            check.rim(photo, np.zeros((3, 3)))
        with self.assertRaisesRegex(ValueError, "RGBA"):
            check.rim(photo[..., :3], np.zeros(photo.shape[:2]))
        with self.assertRaisesRegex(ValueError, "one size"):
            check.rest(photo, photo[:-1], np.zeros(photo.shape[:2]))
