"""Pictures, masks and places as the desk has them, and files."""
import io
import os
import re
from pathlib import Path

import numpy as np
from PIL import Image, ImageCms, ImageOps, UnidentifiedImageError

from . import changes
from .told import WrongCall, told

# Resizing with a sharp filter runs this far over 0 to 1 and less.
OVER = 0.5
MOST_LIGHT = 1000
GIVEN = os.path.join('..', 'given')
ENDINGS = {'.png': 'PNG', '.jpg': 'JPEG', '.jpeg': 'JPEG', '.webp': 'WEBP', '.tif': 'TIFF', '.tiff': 'TIFF'}
# An iPhone photo is pixels under its old name by the time it lies here; a result is never saved so.
PHOTOS = (*ENDINGS, '.heic', '.heif')
LAYERED = ('.psd', '.psb')


def said_shape(value):
    return f'an array of shape {value.shape} and type {value.dtype}' if isinstance(value, np.ndarray) else f'a {type(value).__name__}'


def _numbers(value, name, needed):
    """An array that can be reckoned with: not empty, no nan, and without a last axis of one."""
    if not isinstance(value, np.ndarray) or value.dtype.kind not in 'buif' or not value.size:
        raise WrongCall(f'{name} must be {needed}; this is {said_shape(value)}{", and empty" if isinstance(value, np.ndarray) and not value.size else ""}.')
    if value.dtype.kind == 'f' and not np.isfinite(value).all():
        raise WrongCall(f'{name} must be {needed}; this is {said_shape(value)} with nan or inf in it. np.nan_to_num(x) takes them out.')
    value = np.asarray(value)
    return value[..., 0] if value.ndim == 3 and value.shape[2] == 1 else value


def _to_255(part, name, needed):
    """By its range: 0 to 1, 0 to 255, or 16 bits. What lies a little outside is clipped."""
    if part.dtype == np.uint8:
        return part
    most, least = float(part.max()), float(part.min())
    if part.dtype == np.uint16 and most > 255:
        by = 1 / 257
    elif most > MOST_LIGHT or least < -MOST_LIGHT:
        raise WrongCall(f'{name} must be {needed}; this is {said_shape(part)} from {least:.4g} to {most:.4g}.')
    else:
        by = 255 if part.dtype == bool or part.dtype.kind == 'f' and most <= 1 + OVER else 1
    return np.clip(np.rint(part.astype(np.float32) * by), 0, 255).astype(np.uint8)


def of_pil(image):
    if image.mode[0] in 'IF':
        # Gray in 16 bits, in 32, or in floats from 0 to 1 or to 255.
        grey = np.nan_to_num(np.asarray(image, np.float64))
        most = grey.max()
        by = 1 / 257 if image.mode.startswith('I;16') or 255 < most <= 65_535 else 1 / 16_843_009 if most > 65_535 else 255 if image.mode == 'F' and most <= 1 + OVER else 1
        grey = np.clip(np.rint(grey * by), 0, 255).astype(np.uint8)
        return np.dstack([grey, grey, grey, np.full_like(grey, 255)])
    return np.array(image.convert('RGBA'))


def picture(value, name='img'):
    """RGBA, 8 bit, in one piece of memory, from any usual form: RGB, gray, float from 0 to 1 or 0 to 255, or a PIL picture. A right one comes back as it is.
    What has its picture as .img, such as a photo of a set, is taken by that."""
    value = getattr(value, 'img', value)
    if isinstance(value, Image.Image) and value.width and value.height:
        return of_pil(value)
    if isinstance(value, np.ndarray) and value.ndim == 3 and value.shape[2] == 4 and value.dtype == np.uint8 and value.size:
        return np.ascontiguousarray(value)
    needed = 'a picture (height, width, 4), RGBA, uint8, or RGB, or gray'
    value = _numbers(value, name, needed)
    if value.ndim == 2:
        # Whole numbers of 0 and 1 alone are a mask.
        grey = _to_255(value.astype(bool) if value.dtype.kind in 'ui' and value.max() <= 1 and value.min() >= 0 else value, name, needed)
        return np.dstack([grey, grey, grey, np.full_like(grey, 255)])
    if value.ndim != 3 or value.shape[2] not in (3, 4):
        raise WrongCall(f'{name} must be {needed}; this is {said_shape(value)}.')
    colors = _to_255(value[..., :3], name, needed)
    # Colors to 255 often come with a mask to 1 as their alpha.
    alpha = _to_255(value[..., 3], name, needed) if value.shape[2] == 4 else np.full(value.shape[:2], 255, np.uint8)
    return np.dstack([colors, alpha])


def cover_in(value, name='mask'):
    """How much is covered, height by width, float32 from 0 to 1, from any usual form of a mask; a cut-out or any other picture with an alpha is taken by that."""
    needed = 'a mask (height, width), float from 0 to 1, or a cut-out'
    if isinstance(value, Image.Image):
        value = np.asarray(value if value.mode in ('1', 'L') else value.convert('RGBA'))
    value = _numbers(value, name, needed)
    if value.ndim == 3 and value.shape[2] == 4:
        value = value[..., 3]
    if value.ndim != 2:
        raise WrongCall(f'{name} must be {needed}; this is {said_shape(value)}.')
    if value.dtype == bool:
        return value.astype(np.float32)
    most, least = float(value.max()), float(value.min())
    is_whole = value.dtype.kind in 'ui'
    if least < (0 if is_whole else -OVER) or most > (255 if is_whole else 1 + OVER):
        raise WrongCall(f'{name} must be {needed}; this is {said_shape(value)} from {least:.4g} to {most:.4g}. Divide it by its largest value.')
    value = value.astype(np.float32)
    return value / np.float32(255) if is_whole and most > 1 else np.clip(value, 0, 1)


def mask(value, size, name='mask'):
    """As float32, 0 to 1, as large as the picture. What is taken, `cover_in` says."""
    cover = cover_in(value, name)
    if cover.shape != tuple(size):
        raise WrongCall(f'{name} must be as large as the picture, {tuple(size)}; this is {said_shape(value)}.')
    if not hasattr(value, 'is_soft') and getattr(value, 'ndim', 2) == 3 and value.shape[2] == 4 and cover.min() == 1:
        print(f'{name} is a picture with nothing see-through, so it covers everything. For one thing in it take cg.cutout(img).')
    return cover


def place(value, size, name='box'):
    """(x0, y0, x1, y1) in whole pixels, cut to the picture."""
    try:
        x0, y0, x1, y1 = (float(one) for one in value)
        left, top, right, bottom = max(0, int(np.floor(x0))), max(0, int(np.floor(y0))), min(size[1], int(np.ceil(x1))), min(size[0], int(np.ceil(y1)))
    except (TypeError, ValueError, OverflowError):
        raise WrongCall(f'{name} must be (x0, y0, x1, y1) in pixels of the picture, not {value!r}.') from None
    if right <= left or bottom <= top:
        raise WrongCall(f'{name} {tuple(value)} holds nothing of a picture {size[1]} wide and {size[0]} high. The order is (x0, y0, x1, y1).')
    return left, top, right, bottom


def names_here():
    return sorted({name for folder in ('.', GIVEN) if os.path.isdir(folder) for name in os.listdir(folder) if not name.startswith('.') and os.path.isfile(os.path.join(folder, name))})


def _in_srgb(image):
    profile = image.info.get('icc_profile')
    if not profile or image.mode not in ('RGB', 'RGBA', 'CMYK', 'L'):
        return image
    try:
        own = ImageCms.ImageCmsProfile(io.BytesIO(profile))
        if 'srgb' in ImageCms.getProfileDescription(own).lower():
            return image
        return ImageCms.profileToProfile(image, own, ImageCms.createProfile('sRGB'), outputMode='RGBA' if image.mode == 'RGBA' else 'RGB')
    except (ImageCms.PyCMSError, OSError):
        return image


def finished_picture(data, name=None):
    """The finished picture that lies in a layered file, in sRGB. None: the file itself says that its layers look otherwise now. With a name it is told when its layers are damaged."""
    version, channels, mode = (int.from_bytes(data[at:at + 2], 'big') for at in (4, 12, 24))
    if version != 2:
        with Image.open(io.BytesIO(data)) as image:
            # Of a file that ends too early psd-tools says nothing and leaves the rest of the picture out; this raises.
            image.load()
            plain = None if any(number == 1057 and own[4:5] == b'\0' for number, _, own in image.resources) else _in_srgb(image)
        if mode != 3 or channels <= 3:
            return None if plain is None else of_pil(plain)
    # PIL opens only the smaller kind of these files, and leaves the white in what is half clear: Photoshop mixes it in there.
    from psd_tools import PSDImage
    try:
        file = PSDImage.open(io.BytesIO(data))
        return of_pil(file.topil()) if file.has_preview() else None
    except Exception:
        if version == 2 or plain is None:
            raise
    if name:
        print(f'Note: the layers of {name} are damaged, so only its finished picture was read. Soft edges on clear ground may have white in them.')
    return of_pil(plain)


class Unreadable(WrongCall):
    """A file that nobody can open. .why goes on from its name."""

    def __init__(self, path, why):
        super().__init__(f'{os.path.basename(path)!r} {why}.')
        self.why = why


class NoPicture(Unreadable):
    """A layered file whose layers can be opened, and that holds no finished picture of them."""


def _closed(path, error):
    """What of the file it was that it did not open. An error of the disk or a full memory is none of the file's."""
    if isinstance(error, (MemoryError, WrongCall)) or getattr(error, 'errno', None):
        return error
    if not os.path.getsize(path):
        return Unreadable(path, 'is empty')
    if isinstance(error, Image.DecompressionBombError):
        return Unreadable(path, 'has too many pixels to be opened')
    if path.lower().endswith(LAYERED):
        return Unreadable(path, 'is damaged, or no layered file')
    return Unreadable(path, 'is no picture that can be read here' if isinstance(error, UnidentifiedImageError) else 'is damaged or not whole')


def read_picture(path, is_told=True):
    """A file of pixels or of layers, as cg.open gives it."""
    try:
        if path.lower().endswith(LAYERED):
            img = finished_picture(Path(path).read_bytes(), is_told and os.path.basename(path))
            if img is None:
                raise NoPicture(path, f'holds no finished picture of its layers as they are now; cg.layered({os.path.basename(path)!r}) opens its layers')
            return img
        # By its name PIL maps a plain gray TIFF into memory and turns it upright twice.
        with io.open(path, 'rb') as file, Image.open(file) as image:
            return of_pil(_in_srgb(ImageOps.exif_transpose(image)))
    except Exception as error:
        raise _closed(path, error) from None


def why_unreadable(path):
    """Why read_picture would not open this file, in words that go on from its name, or an empty text. It is quick with a JPEG, which is unpacked small: what is missing or wrong shows there, too."""
    try:
        if path.lower().endswith(LAYERED):
            read_picture(path, is_told=False)
            return ''
        with Image.open(path) as image:
            image.draft(None, (max(1, image.width // 8), max(1, image.height // 8)))
            ImageOps.exif_transpose(image).load()
        return ''
    except Exception as error:
        closed = _closed(path, error)
        if isinstance(closed, Unreadable):
            return closed.why
        raise


@told
def open(name, width=None):
    """cg.open(name, width=None) -> the picture, upright and in sRGB; of a layered file its flat picture. An iPhone photo (.heic) opens, too, and an SVG, drawn as many pixels wide as width says.

    It is a numpy array (height, width, 4), RGBA, uint8, of a file the person gave, such as "mug.jpg", or of one that the program saved. width is for SVG alone, which is sharp at any size and see-through where nothing is drawn."""
    if not isinstance(name, str):
        raise WrongCall(f'the name of a file, not {said_shape(name)}.')
    path = next((path for path in (name, os.path.join(GIVEN, name)) if os.path.isfile(path)), None)
    if not path:
        raise WrongCall(f'there is no file {name!r}. Files here: {", ".join(names_here()) or "none"}.')
    if path.lower().endswith('.svg'):
        from .drawings import drawn
        return drawn(path, width)
    if width is not None:
        raise WrongCall(f'width is for SVG alone; {name!r} has pixels of its own. cv2.resize(img, (width, height), interpolation=cv2.INTER_AREA) makes it smaller.')
    out = read_picture(path)
    if path.startswith(GIVEN):
        changes.remember_file(out)
    return out


@told
def save(img, name, quality=95):
    """cg.save(img, name, quality=95) -> the name; png, jpg, webp or tif by its ending.

    quality 1 to 100 counts for jpg and webp. A jpg has no see-through parts: they come out on white. A mask is saved as a grey picture.
    A plain name without a folder: files stand beside each other in the folder of this request."""
    if not isinstance(name, str) or not re.fullmatch(r'[^/\\\0.][^/\\\0]{0,150}', name):
        raise WrongCall(f'a plain name such as "result.png", not {name!r}.')
    ending = ENDINGS.get(os.path.splitext(name)[1].lower())
    if not ending:
        raise WrongCall(f'{name!r} must end in {", ".join(ENDINGS)}.')
    is_gray, img = isinstance(img, np.ndarray) and img.ndim == 2, picture(img)
    if is_gray:
        image = Image.fromarray(img[..., 0].copy())
    else:
        image = Image.fromarray(img)
        if ending == 'JPEG':
            ground = Image.new('RGB', image.size, (255, 255, 255))
            ground.paste(image, mask=image.getchannel('A'))
            image = ground
    part = f'.part-{name}'
    image.save(part, ending, **({'quality': int(quality), 'subsampling': 0} if ending == 'JPEG' else {'quality': int(quality)} if ending == 'WEBP' else {'compress_level': 3} if ending == 'PNG' else {'compression': 'tiff_lzw'}))
    os.replace(part, name)
    return name
