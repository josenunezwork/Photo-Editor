"""What numpy and OpenCV lack for work on photos. A picture is a numpy array (height, width, 4), RGBA, uint8; a mask is (height, width), float 0 to 1;
a place is (x0, y0, x1, y1) in the picture's own pixels, and arrays are indexed [y, x]."""
from . import check
from .clearing import clear
from .coloring import match, recolor, relight
from .laying import lay
from .layers import doc, text
from .pictures import open, save
from .seeing import NoFinder, NothingFound, cutout, find
from .shadows import shadow
from .talk import ask, finish, goals, look
from .told import WrongCall
from .view import show

# What the guide tells and `from cg import *` gives. cg.ask works and is not in it: nobody can answer in the middle of a run yet.
__all__ = ['open', 'save', 'show', 'find', 'cutout', 'lay', 'goals', 'look', 'finish',
           'recolor', 'match', 'relight', 'shadow', 'clear', 'text', 'doc', 'check', 'NoFinder', 'NothingFound', 'WrongCall']


def __getattr__(name):
    if name.startswith('__'):
        raise AttributeError(name)
    raise AttributeError(f'cg has no {name}. It has {", ".join(one for one in __all__ if one.islower())}. All else is numpy, cv2, PIL, skimage and scipy as they are.')
