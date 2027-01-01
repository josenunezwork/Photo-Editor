"""Pictures, masks and places as the desk has them, and files."""
import io
import os
import re

import numpy as np
from PIL import Image, ImageCms, ImageOps, UnidentifiedImageError

from .told import WrongCall, told

# Resizing with a sharp filter runs this far over 0 to 1 and less.
OVER = 0.5
MOST_LIGHT = 1000
GIVEN = os.path.join('..', 'given')
ENDINGS = {'.png': 'PNG', '.jpg': 'JPEG', '.jpeg': 'JPEG', '.webp': 'WEBP', '.tif': 'TIFF', '.tiff': 'TIFF'}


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
    """RGBA, 8 bit, in one piece of memory, from any usual form: RGB, gray, float from 0 to 1 or 0 to 255, or a PIL picture. A right one comes back as it is."""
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


def _opened(file, name):
    try:
        return Image.open(file)
    except UnidentifiedImageError:
        raise UnidentifiedImageError(f'cannot identify image file {name!r}') from None


@told
def open(name):
    """cg.open("mug.jpg") -> the picture as a numpy array (height, width, 4), RGBA, uint8.
    It opens a file the person gave or one saved in an earlier cell, turned upright and in sRGB; of a layered file its finished picture."""
    if not isinstance(name, str):
        raise WrongCall(f'the name of a file, not {said_shape(name)}.')
    path = next((path for path in (name, os.path.join(GIVEN, name)) if os.path.isfile(path)), None)
    if not path:
        raise WrongCall(f'there is no file {name!r}. Files here: {", ".join(names_here()) or "none"}.')
    # By its name Pillow maps a plain gray TIFF into memory and turns it upright twice.
    with io.open(path, 'rb') as file, _opened(file, name) as image:
        if image.format == 'PSD':
            # Of a file that ends too early psd-tools says nothing and leaves the rest of the picture out; this raises.
            image.load()
            # The finished picture in it is laid on white, and a fourth channel may be only a kept selection: psd-tools knows both.
            from psd_tools import PSDImage
            try:
                whole = PSDImage.open(path).topil()
            except Exception:
                whole = None
                print(f'cg.open: the layers of {name} are damaged, so only its finished picture was read. Soft edges on clear ground may have white in them.')
            return of_pil(whole or image)
        return of_pil(_in_srgb(ImageOps.exif_transpose(image)))


@told
def save(img, name, quality=95):
    """cg.save(img, "name.png") -> the name. png, jpg, webp or tif, by the ending; quality 1 to 100 counts for jpg and webp.
    A jpg has no see-through parts: they come out on white. A mask is saved as a grey picture.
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
