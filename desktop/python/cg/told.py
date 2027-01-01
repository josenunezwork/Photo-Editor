"""A wrong call is answered with what is wrong and the function's own few lines of help."""
import functools
import inspect
import re
import sys


class WrongCall(Exception):
    has_help = False


def _takes(name):
    """The functions of cg that know an option which another does not."""
    cg = sys.modules[__package__]
    return [f'cg.{one}' for one in cg.__all__ if inspect.isfunction(getattr(cg, one)) and name in inspect.signature(getattr(cg, one)).parameters]


def _unknown(error):
    found = re.search(r"unexpected keyword argument '(\w+)'", str(error))
    others = _takes(found[1]) if found else []
    return f'{error}' + (f'. {found[1]} goes with {", ".join(others)}.' if others else '')


def told(function):
    shape = inspect.signature(function)

    def wrong(why):
        error = WrongCall(f'cg.{function.__name__}: {why}\n{inspect.cleandoc(function.__doc__)}')
        error.has_help = True
        return error

    @functools.wraps(function)
    def called(*given, **named):
        try:
            shape.bind(*given, **named)
        except TypeError as error:
            raise wrong(_unknown(error)) from None
        try:
            return function(*given, **named)
        except WrongCall as error:
            raise error if error.has_help else wrong(error) from None

    return called
