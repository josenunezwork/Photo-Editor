"""What lies between `cg` and the desk it runs in: kernel.py puts the desk here."""

desk = None


class Ended(BaseException):
    """Ends the cell and is no error; no `except Exception` of a cell catches it."""


def here():
    if desk is None:
        raise RuntimeError('There is no desk here: this part of cg works only inside a cell.')
    return desk
