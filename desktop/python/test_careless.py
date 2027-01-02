"""Forty masks that leave a piece of their thing standing, on ground that is not even: whoever fills such a place must not call it fine, for a model makes a bowl out of the foot of a vase.
And careful masks of the same things, and six things on plain ground, with which nothing is wrong. All are made out of the app's sample photos. Run: desktop/python/test.sh"""
import unittest
from pathlib import Path

import cv2
import numpy as np

from cg import left_over
from cg.groundfill import place_of

ROOT = Path(__file__).resolve().parents[2] / 'src'
PHOTOS = {'lake': ROOT / 'lib/image/sample-lake.jpg', 'dog': ROOT / 'ui/hub/samples/sample-photo-dog.jpg'}
OUTLINES = {
    'backpack': [(828, 89), (780, 122), (747, 188), (594, 235), (539, 278), (515, 337), (505, 523), (484, 543), (485, 586), (470, 640), (478, 693), (469, 736), (489, 729), (486, 829), (535, 882), (765, 939), (871, 951), (963, 905),
                 (992, 882), (1030, 832), (1055, 822), (1063, 808), (1055, 773), (1062, 704), (1017, 407), (982, 284), (946, 221), (891, 202), (889, 129), (881, 109), (864, 95)],
    'bowl': [(172, 693), (160, 723), (159, 748), (188, 835), (237, 928), (303, 1010), (356, 1053), (402, 1080), (424, 1105), (465, 1127), (517, 1144), (608, 1156), (706, 1151), (795, 1130), (853, 1100), (885, 1070), (948, 1030),
             (1004, 977), (1049, 915), (1090, 835), (1118, 752), (1116, 717), (1095, 680), (1061, 650), (1014, 625), (938, 599), (846, 578), (721, 565), (553, 565), (441, 577), (354, 594), (297, 611), (242, 635), (203, 660)],
    'lamp': [(387, 418), (376, 431), (337, 868), (363, 884), (420, 898), (609, 913), (548, 930), (527, 968), (470, 1000), (423, 1054), (400, 1138), (402, 1192), (417, 1254), (468, 1336), (528, 1378), (589, 1391), (662, 1393),
             (750, 1377), (816, 1326), (853, 1266), (872, 1199), (871, 1114), (851, 1053), (818, 1011), (749, 968), (733, 932), (668, 913), (872, 896), (919, 883), (941, 865), (900, 424), (870, 415), (660, 407)],
    'mug': [(338, 526), (323, 542), (319, 565), (330, 1055), (342, 1139), (357, 1174), (383, 1203), (420, 1229), (503, 1256), (609, 1269), (704, 1265), (812, 1242), (859, 1216), (896, 1185), (916, 1139), (933, 1121), (958, 1076),
            (1050, 1005), (1097, 960), (1143, 890), (1156, 851), (1161, 803), (1149, 735), (1130, 696), (1104, 666), (1058, 636), (950, 609), (936, 589), (932, 542), (898, 520), (791, 495), (589, 485), (416, 503)],
    'shoe': [(1135, 488), (1085, 424), (1044, 331), (996, 263), (971, 259), (951, 267), (928, 319), (908, 337), (873, 352), (858, 348), (837, 300), (816, 287), (789, 283), (766, 302), (740, 342), (719, 357), (685, 415),
             (609, 505), (597, 511), (591, 529), (563, 559), (423, 652), (403, 691), (405, 712), (420, 733), (447, 746), (541, 766), (623, 766), (725, 746), (828, 701), (925, 633), (1089, 565), (1125, 533)],
    'vase': [(440, 323), (399, 331), (390, 340), (384, 443), (375, 488), (356, 554), (348, 602), (343, 685), (340, 898), (340, 1145), (343, 1192), (348, 1215), (357, 1237), (389, 1277), (408, 1292), (437, 1303), (474, 1310),
             (516, 1313), (570, 1311), (602, 1303), (621, 1294), (636, 1282), (667, 1243), (675, 1227), (682, 1194), (684, 1009), (678, 647), (673, 590), (666, 552), (641, 456), (631, 338), (613, 327), (567, 321)],
    'dog': [(1936, 422), (1849, 388), (1643, 387), (1581, 417), (1581, 491), (1622, 491), (1615, 521), (1436, 558), (1226, 472), (1147, 511), (1163, 561), (1278, 659), (1267, 698), (1355, 705), (1352, 878), (1416, 955),
            (1459, 1093), (1413, 1156), (1552, 1163), (1564, 1103), (1527, 1078), (1519, 1032), (1550, 961), (1599, 1016), (1594, 1084), (1626, 1098), (1663, 1079), (1681, 1013), (1650, 947), (1734, 919), (1736, 899),
            (1796, 977), (1763, 1078), (1815, 1136), (1859, 1041), (1840, 819), (1885, 497), (1941, 511)],
    'walker': [(598, 374), (592, 382), (590, 400), (577, 420), (571, 446), (562, 475), (559, 500), (558, 501), (558, 508), (570, 514), (575, 514), (583, 511), (586, 512), (586, 547), (624, 547), (628, 487), (630, 485),
               (642, 482), (646, 473), (646, 466), (645, 465), (641, 441), (633, 415), (633, 412), (625, 400), (623, 395), (620, 374)],
    'sitter': [(577, 829), (575, 833), (572, 854), (548, 878), (544, 896), (544, 904), (556, 962), (574, 972), (595, 974), (604, 976), (615, 976), (616, 975), (623, 975), (631, 973), (640, 973), (660, 986), (686, 986),
               (694, 972), (694, 968), (686, 954), (682, 954), (672, 963), (670, 963), (658, 946), (638, 942), (642, 933), (640, 907), (631, 879), (631, 876), (619, 860), (616, 849), (616, 828), (599, 820), (594, 820)]}
"""In the pixels of the sample photos."""
THINGS, SIDE = ('backpack', 'bowl', 'lamp', 'mug', 'shoe', 'vase'), 420
"""What stands on plain ground in its own photo, and so many pixels the long side of each picture has."""
AROUND = {'dog': ('dog', 880, 180, 1260, 6), 'walker': ('dog', 440, 300, 330, 5), 'sitter': ('lake', 420, 700, 420, 5)}
"""What stands on uneven ground in its own: the photo, left, top and side of the part around it, and how many masks are made of it."""
GROUNDS = {'waves': ('dog', 60, 900, 640), 'sand': ('dog', 1960, 1020, 536), 'water': ('lake', 960, 740, 540), 'mountain': ('lake', 1040, 180, 560)}
"""Bare parts of those two photos, on which the other things are laid."""


def opened(name):
    img = cv2.imread(str(PHOTOS.get(name, ROOT / f'ui/hub/samples/sample-product-{name}.jpg')))[..., ::-1]
    return np.dstack([img, np.full(img.shape[:2], 255, np.uint8)])


def _outline(name, shape, left=0, top=0):
    return cv2.fillPoly(np.zeros(shape[:2], np.uint8), [np.array(OUTLINES[name]) - (left, top)], 1)


def _small(img, mask):
    by = SIDE / max(mask.shape)
    img, mask = (cv2.resize(one, None, fx=by, fy=by, interpolation=cv2.INTER_AREA if by < 1 else cv2.INTER_CUBIC) for one in (img, mask.astype(np.float32)))
    return img, (mask > 0.5).astype(np.uint8)


def _laid(thing, mask, ground):
    """That thing on that ground, half as high as it."""
    x, y, wide, high = cv2.boundingRect(mask)
    by = 0.5 * len(ground) / max(wide, high)
    part = np.s_[y:y + high, x:x + wide]
    cut, cover = (cv2.resize(one[part], None, fx=by, fy=by, interpolation=cv2.INTER_AREA) for one in (thing, mask.astype(np.float32)))
    top, left = (len(ground) - len(cover)) // 2, (ground.shape[1] - cover.shape[1]) // 2
    out, whole, here = ground.copy(), np.zeros(ground.shape[:2], np.uint8), np.s_[top:top + len(cover), left:left + cover.shape[1]]
    out[here] = np.rint(out[here] * (1 - cover[..., None]) + cut * cover[..., None])
    whole[here] = cover > 0.05
    return out, whole


def _standing(name, ground, high, x, y, turn):
    """That thing on that ground, so high, with its middle there, turned by so many degrees."""
    whole = opened(name)
    mask = _outline(name, whole.shape)
    left, top, wide, tall = cv2.boundingRect(mask)
    way = cv2.getRotationMatrix2D((left + wide / 2, top + tall / 2), turn, high / tall)
    way[:, 2] += x - left - wide / 2, y - top - tall / 2
    thing, cover = (cv2.warpAffine(cv2.GaussianBlur(one, (0, 0), 0.5 * tall / high), way, ground.shape[1::-1], borderMode=edge)
                    for one, edge in ((whole, cv2.BORDER_REPLICATE), (mask.astype(np.float32), cv2.BORDER_CONSTANT)))
    return np.rint(ground * (1 - cover[..., None]) + thing * cover[..., None]).astype(np.uint8), (cover > 0.05).astype(np.uint8)


def _careful(mask):
    return cv2.dilate(mask, np.ones((5, 5), np.uint8)).astype(np.float32)


def _careless(mask, n):
    """The careful mask without all that lies past a line, which turns and moves from one to the next."""
    ys, xs = np.nonzero(mask)
    turn, share = np.radians(137.5 * n), 0.12 + 0.05 * (n % 5)
    high, wide = np.mgrid[:mask.shape[0], :mask.shape[1]]
    along = wide * np.cos(turn) + high * np.sin(turn)
    return _careful(mask) * (along < np.quantile(along[ys, xs], 1 - share))


def plain():
    """Each thing on plain ground: name, picture and careful mask."""
    for name in THINGS:
        whole = opened(name)
        img, mask = _small(whole, _outline(name, whole.shape))
        yield name, img, _careful(mask)


def uneven():
    """Each thing on uneven ground: name, picture, careful mask, and the careless ones, forty in all."""
    n = 0
    for name, (photo, left, top, side, many) in AROUND.items():
        part = opened(photo)[top:top + side, left:left + side]
        img, mask = _small(part, _outline(name, part.shape, left, top))
        yield name, img, _careful(mask), [_careless(mask, n + one) for one in range(1, many + 1)]
        n += many
    for name in THINGS:
        whole = opened(name)
        for ground, (photo, left, top, side) in GROUNDS.items():
            n += 1
            bare, _ = _small(opened(photo)[top:top + side, left:left + side], np.zeros((side, side)))
            img, mask = _laid(whole, _outline(name, whole.shape), bare)
            yield f'{name} on {ground}', img, _careful(mask), [_careless(mask, n)]


class Careless(unittest.TestCase):
    def test_what_a_careless_mask_left_standing_is_seen_and_with_a_careful_one_there_is_nothing(self):
        many, missed = 0, []
        for name, img, careful, careless in [*uneven(), *((*one, []) for one in plain())]:
            self.assertIsNone(getattr(left_over.find(img, place_of(careful)), 'box', None), name)
            for mask in careless:
                many += 1
                missed += [] if getattr(left_over.find(img, place_of(mask)), 'box', None) else [f'{name} {many}']
        self.assertEqual(many, 40)
        # The fill model, asked twice, sees what has no color of its own (carried_on.py).
        self.assertLessEqual(len(missed), 4, missed)

    def test_a_narrow_side_of_a_thing_is_seen_where_the_ground_has_its_color_strewn(self):
        # A gray vase and a pale lamp on wet sand and water, which have such a color in many a spot.
        beach = np.ascontiguousarray(cv2.resize(opened('dog')[:, ::-1], None, fx=0.62, fy=0.62, interpolation=cv2.INTER_AREA))
        for name, side, part, *where in (('vase', 'right', 4, 117, 1149, 698, 2), ('lamp', 'right', 6, 228, 576, 583, -6), ('lamp', 'left', 6, 150, 634, 699, -20)):
            img, mask = _standing(name, beach, *where)
            self.assertIsNone(left_over.find(img, place_of(_careful(mask))), name)
            x, _, wide, _ = cv2.boundingRect(mask)
            cut, careless = x + wide // part if side == 'left' else x + wide - wide // part, _careful(mask)
            careless[:, slice(0, cut) if side == 'left' else slice(cut, None)] = 0
            left, top, right, bottom = left_over.find(img, place_of(careless)).box
            self.assertTrue(x - 9 < left < right < cut if side == 'left' else cut < left < right < x + wide + 9, (name, left, top, right, bottom))

    def test_a_tile_of_the_color_of_what_stands_on_it_is_no_piece_of_that(self):
        ys, xs = np.mgrid[:900, :1300]
        away, tones = np.hypot(ys - 430, xs - 640), np.random.default_rng(5).normal(222, 2, (15, 22))
        floor = np.where((ys % 60 < 4) | (xs % 60 < 4), 150, tones[ys // 60, xs // 60])
        light = np.where(away < 105, 236 - 0.03 * (xs - 640), floor) + np.random.default_rng(6).normal(0, 1.5, ys.shape)
        img = np.dstack([np.repeat(np.clip(light, 0, 255)[..., None], 3, 2), np.full(ys.shape, 255)]).astype(np.uint8)
        for more in (4, 30, 45, 60):
            self.assertIsNone(left_over.find(img, away < 105 + more), more)

    def test_strokes_light_paths_match_plain_formula_to_the_byte(self):
        def plain_light(color, on, far):
            high, wide = on.shape
            if far > 8 and min(high, wide) > 16:
                by = far / 6
                small = (max(2, round(wide / by)), max(2, round(high / by)))
                much_s = cv2.GaussianBlur(cv2.resize(on.astype(np.float32), small, interpolation=cv2.INTER_AREA), (0, 0), 6)
                sum_s = cv2.GaussianBlur(cv2.resize(np.where(on[..., None], color, 0).astype(np.float32), small, interpolation=cv2.INTER_AREA), (0, 0), 6)
                much = cv2.resize(much_s, (wide, high), interpolation=cv2.INTER_LINEAR)
                summed = cv2.resize(sum_s, (wide, high), interpolation=cv2.INTER_LINEAR)
            else:
                much = cv2.GaussianBlur(on.astype(np.float32), (0, 0), far)
                summed = cv2.GaussianBlur(np.where(on[..., None], color, 0).astype(np.float32), (0, 0), far)
            is_alone = much < 1e-3
            near = summed / np.maximum(much, 1e-3)[..., None]
            if is_alone.any():
                near = np.where(is_alone[..., None], np.median(color[on], axis=0) if on.any() else 0, near)
            return near, is_alone

        for (h, w), font_scale, thick in (((220, 320), 1.4, 5), ((700, 1200), 4.5, 14)):
            rng = np.random.default_rng(7)
            img = np.full((h, w, 4), 255, np.uint8)
            img[..., :3] = np.clip(220 + rng.integers(-4, 5, (h, w, 3)), 0, 255)
            text = np.zeros((h, w), np.uint8)
            cv2.putText(text, 'MUG', (w // 12, int(h * 0.65)), cv2.FONT_HERSHEY_SIMPLEX, font_scale, 255, thick, cv2.LINE_AA)
            t_f = text.astype(np.float32) / 255
            img[..., :3] = np.rint(img[..., :3] * (1 - t_f[..., None]) + np.array([25, 35, 90]) * t_f[..., None]).astype(np.uint8)
            _, xs = np.nonzero(text > 127)
            mask = (text > 127).astype(np.float32)
            mask[:, int(xs.min() + (xs.max() - xs.min()) * 0.85):] = 0
            rim = cv2.dilate((mask > 0.15).astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
            color = cv2.GaussianBlur(left_over._lab(img[..., :3].astype(np.float32)), (0, 0), 1)
            far = max(6, left_over.REACH * max(w, h))
            ref_near, ref_alone = plain_light(color, ~rim, far)
            got_near, got_alone = left_over._light_of(color, ~rim, far)
            np.testing.assert_array_equal(got_alone, ref_alone)
            np.testing.assert_array_equal(got_near, ref_near)
            found = left_over.strokes(img, mask, rim)
            self.assertIsNotNone(found)
            self.assertGreater(np.count_nonzero((found[0] >= 0.5) & (mask < 0.5)), 0)


if __name__ == '__main__':
    unittest.main()
