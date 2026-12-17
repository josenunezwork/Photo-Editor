#!/usr/bin/env bash
# Spike runner for encoderParity.py: Core ML vs PyTorch-MPS SAM 3.1 image encoder. Bench-only; numbers land under
# .tmp/bench/samCoreml/. Uses its own venv (.tmp/samcoreml-venv), never the engine's SAM venv.
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
venv="$root/.tmp/samcoreml-venv"
out="$root/.tmp/bench/samCoreml"
script="$root/scripts/bench/samCoreml/encoderParity.py"
if [[ ! -x "$venv/bin/python" ]]; then
  uv venv -q "$venv" --python python3.12
  uv pip install -q --python "$venv/bin/python" torch==2.13.0 torchvision coremltools numpy opencv-python-headless
fi
mkdir -p "$out"
"$venv/bin/python" -c 'import torch, coremltools, numpy, cv2; print("versions torch", torch.__version__, "coremltools", coremltools.__version__, "numpy", numpy.__version__, "opencv", cv2.__version__)' | tee "$out/versions.txt"
if [[ ! -d "$out/samEncoder-fp16.mlpackage" ]]; then
  "$venv/bin/python" -I "$script" convert --out "$out"
fi
for backend in mps coreml-all coreml-ne; do
  "$venv/bin/python" -I "$script" run --backend "$backend" --out "$out" "$@"
done
"$venv/bin/python" -I "$script" compare --out "$out" | tee "$out/table.txt"
