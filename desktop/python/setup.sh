#!/bin/sh
# Makes the Python of the desk, once for all working copies on this Mac, the same that the Mac app ships (desktop/scripts/deskPython.mjs).
# It needs Node and nothing else. `setup.sh --where` only says the place.
exec node "$(dirname "$0")/../scripts/deskPython.mjs" "$@"
