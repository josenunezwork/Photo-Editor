#!/bin/sh
# Makes the Python of the desk for development in .tmp/pydesk/env. It takes the packages of requirements.txt from PyPI as built wheels only, so no package runs code to install itself.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
env="$here/../../.tmp/pydesk/env"
command -v uv >/dev/null || { echo 'uv is not on this Mac: https://docs.astral.sh/uv/' >&2; exit 1; }
uv venv --no-config --allow-existing --no-python-downloads --python 3.12 "$env"
uv pip sync --no-config --python "$env/bin/python" --default-index https://pypi.org/simple --only-binary :all: "$here/requirements.txt"
"$env/bin/python" -I -c 'import cv2, numpy, PIL, psd_tools, scipy, skimage; print("The desk has its Python.")'
