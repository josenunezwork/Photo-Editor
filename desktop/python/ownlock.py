"""The second hold on the desk's lock. macOS closes a process in once and no second time, so the two do not lie over each other: where anything that the
lock forbids goes through, this Python closes itself in by rules of its own (ownlock.sb), and where that is refused or not enough it goes no further."""
import ctypes
import json
import os
import socket
import sys

SYSTEM = ctypes.CDLL('/usr/lib/libSystem.B.dylib', use_errno=True)
UTF8 = 0x08000100


def start_server():
    with socket.socket() as own:
        own.bind(('127.0.0.1', 0))


def list_people():
    return os.listdir('/Users')


def _told(answer):
    if answer != 0:
        raise OSError(ctypes.get_errno(), 'refused')


def read_name_of_mac():
    """Often the person's own name."""
    room = ctypes.create_string_buffer(1024)
    _told(SYSTEM.sysctlbyname(b'kern.hostname', room, ctypes.byref(ctypes.c_size_t(len(room))), None, 0))
    return room.value


def read_words_of_parent():
    """The words and the environment that another process was started with (KERN_PROCARGS2)."""
    asked, size = (ctypes.c_int * 3)(1, 49, os.getppid()), ctypes.c_size_t(1 << 20)
    room = ctypes.create_string_buffer(size.value)
    _told(SYSTEM.sysctl(asked, 3, room, ctypes.byref(size), None, 0))
    return room.raw[:size.value]


def read_number_of_mac():
    """A property of the registry of devices. Refused, it is only missing there; no Mac is without one."""
    core = ctypes.CDLL('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
    devices = ctypes.CDLL('/System/Library/Frameworks/IOKit.framework/IOKit')
    core.CFStringCreateWithCString.restype = devices.IOServiceMatching.restype = devices.IORegistryEntryCreateCFProperty.restype = ctypes.c_void_p
    core.CFStringCreateWithCString.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_uint32]
    devices.IOServiceGetMatchingService.argtypes = [ctypes.c_uint, ctypes.c_void_p]
    devices.IORegistryEntryCreateCFProperty.argtypes = [ctypes.c_uint, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint32]
    this_mac = devices.IOServiceGetMatchingService(0, devices.IOServiceMatching(b'IOPlatformExpertDevice'))
    if not devices.IORegistryEntryCreateCFProperty(this_mac, core.CFStringCreateWithCString(None, b'IOPlatformUUID', UTF8), None, 0):
        raise PermissionError(1, 'refused')


FORBIDDEN = (read_number_of_mac, read_name_of_mac, read_words_of_parent, start_server, list_people)


def goes_through(act):
    """Also where it fails in another way than by a refusal: then nobody knows."""
    try:
        act()
    except PermissionError:
        return False
    except Exception:
        return True
    return True


def close_in(profile, places):
    if not any(map(goes_through, FORBIDDEN)):
        return
    lay = SYSTEM.sandbox_init_with_parameters
    lay.argtypes = [ctypes.c_char_p, ctypes.c_uint64, ctypes.POINTER(ctypes.c_char_p), ctypes.POINTER(ctypes.c_char_p)]
    flat = [part.encode() for pair in json.loads(places).items() for part in pair]
    with open(profile, 'rb') as file:
        rules = file.read()
    why = ctypes.c_char_p()
    lay(rules, 0, (ctypes.c_char_p * (len(flat) + 1))(*flat, None), ctypes.byref(why))
    open_still = [act.__name__ for act in FORBIDDEN if goes_through(act)]
    if open_still:
        sys.exit(f'The lock of the desk does not hold on this Mac ({", ".join(open_still)}), so no program runs.')
