"""Checks by measurement. Each takes RGBA pictures and masks from 0 to 1, and gives `.ok`, `.why` and `.numbers`."""
from ._apart import apart
from ._changed import changed, not_empty
from ._cleared import fill, rest
from ._color import color
from ._cut_shadow import cut_shadow
from ._held import ground, thing, untouched, whole
from ._parts import parts
from ._pasted import pasted
from ._print_place import print_place
from ._result import Fault, Result
from ._rim import rim
from ._unasked import unasked

__all__ = ["Fault", "Result", "apart", "changed", "color", "cut_shadow", "fill", "ground", "not_empty", "parts", "pasted", "print_place", "rest", "rim", "thing", "unasked", "untouched", "whole"]
