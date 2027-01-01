"""Checks by measurement. Each takes RGBA pictures and masks from 0 to 1, and gives `.ok`, `.why` and `.numbers`."""
from ._changed import changed, not_empty
from ._color import color
from ._fill import fill
from ._held import ground, thing, untouched, whole
from ._parts import parts
from ._pasted import pasted
from ._print_place import print_place
from ._rest import rest
from ._result import Fault, Result
from ._rim import rim
from ._unasked import unasked

__all__ = ["Fault", "Result", "changed", "color", "fill", "ground", "not_empty", "parts", "pasted", "print_place", "rest", "rim", "thing", "unasked", "untouched", "whole"]
