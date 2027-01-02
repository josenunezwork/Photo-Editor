"""A frame and a mat around a picture."""
import numpy as np

from .asked import color_of, made, number
from .layout import sized
from .pictures import picture
from .told import WrongCall, told

ALIKE, MOSTLY = 12, 0.5
"""Two colors that differ by no more steps of 255 than that look like one side by side; and a mat is lost where so much of what lies beside it has its color."""


@told
def frame(img, width, color='#000000', mat=0, mat_color='#ffffff', inside=False):
    """cg.frame(img, width, color="#000000", mat=0, mat_color="#ffffff", inside=False) -> a frame, and a mat between it and the picture, so many pixels wide; inside=True keeps the size.

    The picture stays whole: with inside=True it is made smaller to have room. width=0 leaves the frame out.
    The result has .ok and .why: False where the mat cannot be seen, for it has the color of the picture's own edge, or of a white page around it and no frame closes it off."""
    img = picture(img)
    width, mat = (round(number(one, 0, max(img.shape[:2]), name)) for one, name in ((width, 'width'), (mat, 'mat')))
    color, mat_color = ([int(name[n:n + 2], 16) for n in (1, 3, 5)] for name in (color_of(color), color_of(mat_color, 'mat_color')))
    if not isinstance(inside, bool) or not width + mat:
        raise WrongCall('inside is True or False, and width or mat more than 0.')
    if inside:
        by = min(1 - 2 * (width + mat) / side for side in img.shape[:2])
        if by < 0.2:
            raise WrongCall(f'a frame and a mat of {width + mat} pixels on each side leave no room for the picture.')
    high, wide = img.shape[:2]
    part = sized(img, round(wide * by), round(high * by)) if inside else img
    down, across = (high - part.shape[0], wide - part.shape[1]) if inside else (2 * (width + mat),) * 2
    out = np.full((part.shape[0] + down, part.shape[1] + across, 4), (*color, 255), np.uint8)
    if mat:
        out[width:len(out) - width, width:out.shape[1] - width, :3] = mat_color
    place = np.s_[down // 2:down // 2 + part.shape[0], across // 2:across // 2 + part.shape[1]]
    cover = part[..., 3:].astype(np.float32) / 255
    out[place][..., :3] = np.rint(part[..., :3] * cover + out[place][..., :3] * (1 - cover))

    def is_like(one, other):
        return float((np.abs(np.asarray(one, int) - np.asarray(other, int)).max(-1) <= ALIKE).mean()) > MOSTLY
    shown = out[place]
    edge = np.concatenate([shown[0], shown[-1], shown[:, 0], shown[:, -1]])[:, :3]
    lost = [] if not mat else [why for is_so, why in (
        (is_like(edge, mat_color), 'The edge of the picture has the color of the mat, so nobody sees where the mat begins: take another mat_color, or another ground in the picture.'),
        (width and is_like(color, mat_color), 'The frame has the color of the mat.'),
        (not width and is_like(mat_color, (255, 255, 255)), 'No frame closes off the white mat, so it is lost on a white page.')) if is_so]
    return made(out, not lost, ' '.join(lost), 'frame')
