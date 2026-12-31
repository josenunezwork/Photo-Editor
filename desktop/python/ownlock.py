"""The second hold on the desk's lock. macOS closes a process in once and no second time, so the two do not lie over each other: where the lock that
the app started this Python in does not hold, this Python closes itself in by the same rules, and where that fails too it goes no further."""
import ctypes
import json
import os
import socket
import sys


def _is_refused(act):
    try:
        act()
    except PermissionError:
        return True
    except OSError:
        return False
    return False


def is_closed():
    """Tries what the lock forbids: a server of its own, and a look at who uses this Mac."""
    with socket.socket() as own:
        return _is_refused(lambda: own.bind(('127.0.0.1', 0))) and _is_refused(lambda: os.listdir('/Users'))


def close_in(profile, places):
    if is_closed():
        return
    lay = ctypes.CDLL('/usr/lib/libSystem.B.dylib').sandbox_init_with_parameters
    lay.argtypes = [ctypes.c_char_p, ctypes.c_uint64, ctypes.POINTER(ctypes.c_char_p), ctypes.POINTER(ctypes.c_char_p)]
    flat = [part.encode() for pair in json.loads(places).items() for part in pair]
    with open(profile, 'rb') as file:
        rules = file.read()
    why = ctypes.c_char_p()
    done = lay(rules, 0, (ctypes.c_char_p * (len(flat) + 1))(*flat, None), ctypes.byref(why))
    if done != 0 or not is_closed():
        sys.exit('The lock of the desk does not hold on this Mac, so no program runs.')
