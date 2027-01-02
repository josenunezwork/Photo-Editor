"""What numpy and OpenCV lack for work on photos. A picture is a numpy array (height, width, 4), RGBA, uint8; a mask is (height, width), float 0 to 1;
a place is (x0, y0, x1, y1) in the picture's own pixels, and arrays are indexed [y, x]."""
from . import check
from .clearing import clear
from .coloring import match, recolor, relight
from .each import each
from .framing import frame
from .layered import layered
from .layers import doc, text
from .laying import lay
from .layout import fit, grid
from .lettering import paragraph, plate, text_on_arc, text_size
from .one_look import same
from .complete_parts import complete_parts
from .parts import parts
from .pictures import open, save
from .printing import print_on
from .rooms import free_room
from .seeing import NoFinder, NothingFound, cutout, find
from .sets import photos, usual
from .shading import apply_shading, shading_of
from .shadows import shadow
from .sheet import sheet
from .stickers import sticker
from .talk import ask, finish, goals, look
from .told import WrongCall
from .variants import variants
from .view import from_view, show
from .writing import write_on
from .extending import extend

# What the guide tells and `from cg import *` gives. cg.ask works and is not in it: nobody can answer in the middle of a run yet.
__all__ = ['open', 'save', 'show', 'from_view', 'find', 'cutout', 'parts', 'complete_parts', 'lay', 'extend', 'goals', 'look', 'finish',
           'recolor', 'match', 'relight', 'shadow', 'clear', 'text', 'doc',
           'photos', 'each', 'usual', 'same', 'sheet', 'grid', 'fit', 'frame', 'layered', 'variants',
           'print_on', 'free_room', 'paragraph', 'text_size', 'text_on_arc', 'plate', 'write_on', 'sticker', 'shading_of', 'apply_shading', 'check', 'NoFinder', 'NothingFound', 'WrongCall']


def __getattr__(name):
    if name.startswith('__'):
        raise AttributeError(name)
    raise AttributeError(f'cg has no {name}. It has {", ".join(one for one in __all__ if one.islower())}. All else is numpy, cv2, PIL and scipy as they are.')
