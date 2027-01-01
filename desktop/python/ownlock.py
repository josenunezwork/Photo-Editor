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


def _read_by_name(name):
    room = ctypes.create_string_buffer(1024)
    _told(SYSTEM.sysctlbyname(name, room, ctypes.byref(ctypes.c_size_t(len(room))), None, 0))


def read_name_of_mac():
    """Often the person's own name."""
    _read_by_name(b'kern.hostname')


def read_print_of_system():
    _read_by_name(b'kern.uuid')


def read_home_network():
    """The table of the Macs, phones and boxes near by (PF_ROUTE, NET_RT_FLAGS)."""
    _told(SYSTEM.sysctl((ctypes.c_int * 6)(4, 17, 0, 0, 1, 0), 6, None, ctypes.byref(ctypes.c_size_t(0)), None, 0))


def reach_network():
    """Joined without a word: nothing is sent, also where it goes through."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as own:
        own.connect(('192.0.2.1', 9))


def start_program():
    os.waitpid(os.posix_spawn('/usr/bin/true', ['true'], {}), 0)


def leave_memory():
    """Memory that other processes can read and that outlives this one."""
    at = SYSTEM.shmget(0, 4096, 0o1600)
    if at < 0:
        _told(at)
    SYSTEM.shmctl(at, 0, None)


def start_self_again():
    child = os.fork()
    if child == 0:
        os._exit(0)
    os.waitpid(child, 0)


def ask_service():
    """The clipboard, for one. Without a lock it may also be missing, where nobody has signed in."""
    port = ctypes.c_uint(0)
    if SYSTEM.bootstrap_look_up(ctypes.c_uint.in_dll(SYSTEM, 'bootstrap_port'), b'com.apple.pasteboard.1', ctypes.byref(port)) != 0:
        raise PermissionError(1, 'refused')


def _open_to_write(path):
    """And write nothing. Never a signed file: macOS ends every process that runs one which was opened so."""
    with open(path, 'ab'):
        pass


def change_own_code():
    _open_to_write(__file__)


def change_python():
    _open_to_write(os.path.join(sys.prefix, 'desk-is-ready'))


def write_outside():
    """Beside the folder that it may write in, where the app keeps its record."""
    beside = os.path.join('..', f'.tried-{os.getpid()}')
    _open_to_write(beside)
    os.remove(beside)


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


FORBIDDEN = (read_number_of_mac, read_name_of_mac, read_words_of_parent, read_print_of_system, read_home_network, start_server, reach_network, list_people, start_program, leave_memory, start_self_again, ask_service, change_own_code, change_python, write_outside)


def goes_through(act):
    """Also where it fails in another way than by a refusal: then nobody knows."""
    try:
        act()
    except PermissionError:
        return False
    except Exception:
        return True
    return True


def is_closed():
    """What macOS itself says of this process, whatever the tries say."""
    return SYSTEM.sandbox_check(os.getpid(), None, 0) == 1


def close_in(profile, places):
    if is_closed() and not any(map(goes_through, FORBIDDEN)):
        return
    lay = SYSTEM.sandbox_init_with_parameters
    lay.argtypes = [ctypes.c_char_p, ctypes.c_uint64, ctypes.POINTER(ctypes.c_char_p), ctypes.POINTER(ctypes.c_char_p)]
    flat = [part.encode() for pair in json.loads(places).items() for part in pair]
    with open(profile, 'rb') as file:
        rules = file.read()
    why = ctypes.c_char_p()
    is_laid = lay(rules, 0, (ctypes.c_char_p * (len(flat) + 1))(*flat, None), ctypes.byref(why)) == 0
    open_still = [act.__name__ for act in FORBIDDEN if goes_through(act)]
    if open_still or not is_laid or not is_closed():
        sys.exit(f'The lock of the desk does not hold on this Mac ({", ".join(open_still) or "macOS did not lay it"}), so no program runs.')
