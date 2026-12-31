#!/bin/sh
# Makes the Python of the desk for development, once for all working copies on this Mac: in the person's own folder, where place.txt says, under a print of
# requirements.txt, so a changed list makes a new one beside the old. It takes the packages from PyPI as built wheels only, so no package runs code to
# install itself. `setup.sh --where` only says the place (desktop/scripts/pydesk/lockedPython.ts reads the same file).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
print=$(shasum -a 256 "$here/requirements.txt" | cut -c 1-16)
env="$HOME/$(cat "$here/place.txt")/$print"
if [ "${1:-}" = --where ]; then echo "$env"; exit 0; fi
if [ -f "$env/desk-is-ready" ]; then echo "The desk has its Python: $env"; exit 0; fi
command -v uv >/dev/null || { echo 'uv is not on this Mac: https://docs.astral.sh/uv/' >&2; exit 1; }
uv venv --no-config --allow-existing --no-python-downloads --python 3.12 "$env"
uv pip sync --no-config --python "$env/bin/python" --default-index https://pypi.org/simple --only-binary :all: "$here/requirements.txt"
"$env/bin/python" -I -c 'import cv2, numpy, PIL, psd_tools, scipy, skimage'
# Written last: without it a set-up that was broken off counts as none.
touch "$env/desk-is-ready"
echo "The desk has its Python: $env"
