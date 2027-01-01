"""A wrong call is answered with what is wrong and the function's own few lines of help."""
import functools
import inspect


class WrongCall(Exception):
    has_help = False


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
            raise wrong(error) from None
        try:
            return function(*given, **named)
        except WrongCall as error:
            raise error if error.has_help else wrong(error) from None

    return called
