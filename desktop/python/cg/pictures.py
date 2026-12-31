"""Pictures, masks and places as the desk has them, and files."""
import io
import os
import re

import numpy as np
from PIL import Image, ImageCms, ImageOps

from .told import WrongCall, told

# So far may a sum run over 1 that is meant to be 1.
ROUNDED = 1e-3
GIVEN = os.path.join('..', 'given')
ENDINGS = {'.png': 'PNG', '.jpg': 'JPEG', '.jpeg': 'JPEG', '.webp': 'WEBP', '.tif': 'TIFF', '.tiff': 'TIFF'}


def said_shape(value):
    return f'an array of shape {value.shape} and type {value.dtype}' if isinstance(value, np.ndarray) else f'a {type(value).__name__}'


def picture(value, name='img'):
    """The array itself, in one piece of memory, or a wrong call that says how to come to a right one."""
    if not isinstance(value, np.ndarray) or value.ndim != 3 or value.shape[2] != 4 or value.dtype != np.uint8 or not value.size:
        more = ' Add the fourth channel with np.dstack([rgb, np.full(rgb.shape[:2], 255, np.uint8)]).' if isinstance(value, np.ndarray) and value.ndim == 3 and value.shape[2] == 3 else ''
        more += ' Round and clip first: np.clip(np.rint(x), 0, 255).astype(np.uint8).' if isinstance(value, np.ndarray) and value.dtype != np.uint8 else ''
        raise WrongCall(f'{name} must be a picture (height, width, 4), RGBA, uint8; this is {said_shape(value)}.{more}')
    return np.ascontiguousarray(value)


def cover_in(value, name='mask'):
    """What covers, height by width: a cut-out or any other picture is taken by its alpha, and whole numbers up to 255 as shares of 255. A mask comes back as it is."""
    if not isinstance(value, np.ndarray) or value.dtype != np.uint8:
        return value
    if value.ndim == 3 and value.shape[2] == 4:
        alpha = np.asarray(value)[..., 3]
        if not hasattr(value, 'is_soft') and alpha.size and alpha.min() == 255:
            raise WrongCall(f'{name} is a whole picture and holds nothing apart: nothing of it is see-through. Take cg.cutout(img), or a mask.')
        return alpha / np.float32(255)
    return value / np.float32(255 if value.size and value.max() > 1 else 1) if value.ndim == 2 else value


def mask(value, size, name='mask'):
    """As float32, 0 to 1. True and false count as 1 and 0; what else is taken, `cover_in` says."""
    value = cover_in(value, name)
    if not isinstance(value, np.ndarray) or value.shape != tuple(size):
        raise WrongCall(f'{name} must be a mask (height, width) or a cut-out as large as the picture, {tuple(size)}; this is {said_shape(value)}.')
    if value.dtype != bool and (not np.issubdtype(value.dtype, np.floating) or not np.isfinite(value).all() or value.min() < -ROUNDED or value.max() > 1 + ROUNDED):
        raise WrongCall(f'{name} must be float from 0 to 1; this is {said_shape(value)} from {value.min()} to {value.max()}.')
    return np.clip(np.asarray(value, np.float32), 0, 1)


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


@told
def open(name):
    """cg.open("mug.jpg") -> the picture as a numpy array (height, width, 4), RGBA, uint8.
    It opens a file the person gave or one saved in an earlier cell, turned upright and in sRGB."""
    if not isinstance(name, str):
        raise WrongCall(f'the name of a file, not {said_shape(name)}.')
    path = next((path for path in (name, os.path.join(GIVEN, name)) if os.path.isfile(path)), None)
    if not path:
        raise WrongCall(f'there is no file {name!r}. Files here: {", ".join(names_here()) or "none"}.')
    with Image.open(path) as image:
        if image.mode.startswith('I;16'):
            grey = np.rint(np.asarray(image, np.float32) / 257).astype(np.uint8)
            return np.dstack([grey, grey, grey, np.full_like(grey, 255)])
        return np.array(_in_srgb(ImageOps.exif_transpose(image)).convert('RGBA'))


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
    if isinstance(img, np.ndarray) and img.ndim == 2:
        image = Image.fromarray(np.rint(mask(img, img.shape, 'img') * 255).astype(np.uint8))
    else:
        image = Image.fromarray(picture(img))
        if ending == 'JPEG':
            ground = Image.new('RGB', image.size, (255, 255, 255))
            ground.paste(image, mask=image.getchannel('A'))
            image = ground
    part = f'.part-{name}'
    image.save(part, ending, **({'quality': int(quality), 'subsampling': 0} if ending == 'JPEG' else {'quality': int(quality)} if ending == 'WEBP' else {'compress_level': 3} if ending == 'PNG' else {'compression': 'tiff_lzw'}))
    os.replace(part, name)
    return name
