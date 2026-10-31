# SAM 2.1 local selection setup

The optional SAM selector runs only through the paired image worker in an
agentic build. It never uploads pixels and does not enable provider calls.

Use the evaluated, pinned runtime paths:

```sh
npm run automation:image-worker -- --origin http://127.0.0.1:5173 \
  --sam-python /Users/josenunez/Projects/sam-mac-evaluation-20261031/.venv/bin/python \
  --sam-checkpoint /Users/josenunez/Projects/sam-mac-evaluation-20261031/weights/sam2.1_hiera_small.pt \
  --sam-code-root /Users/josenunez/Projects/sam-mac-evaluation-20261031/muggled_sam
```

All three SAM arguments are required together. The worker verifies the official
checkpoint SHA-256 and the pinned MuggledSAM revision before it reports ready.
It requires Apple MPS; it does not silently use CPU. Keep the printed pairing
URI private and enter it only into the paired local editor session.

`GET /v1/sam/status` reports metadata only. `POST /v1/sam/segment` accepts a
closed, bounded `sam2-selection-v1` request. It accepts only source RGBA bytes
and normalized point/rectangle prompts. Missing dependencies, changed weights,
or a child failure report unavailable; restart the worker after correcting the
local setup.
