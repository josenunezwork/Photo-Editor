# SAM 2.1 Local Selection

The optional SAM selector runs only through the paired image worker in an
agentic build. It never uploads pixels and does not enable provider calls.

On this Mac, the evaluated environment and official 184 MB Small checkpoint are
already installed in `~/Projects/sam-mac-evaluation-20261031`. No Hugging Face
approval is needed for this checkpoint. Start the agentic editor in one terminal:

```sh
VITE_AGENTIC_BUILD=true npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Start the worker in a second terminal, using the evaluated runtime:

```sh
npm run automation:image-worker -- --origin http://127.0.0.1:5173 \
  --sam-python /Users/josenunez/Projects/sam-mac-evaluation-20261031/.venv/bin/python \
  --sam-checkpoint /Users/josenunez/Projects/sam-mac-evaluation-20261031/weights/sam2.1_hiera_small.pt \
  --sam-code-root /Users/josenunez/Projects/sam-mac-evaluation-20261031/muggled_sam
```

All three SAM arguments are required together. The worker verifies the official
checkpoint SHA-256 and all Python source bytes from the pinned MuggledSAM revision
before it reports ready. Readiness also waits for the model to load successfully.
It requires Apple MPS; it does not silently use CPU. Keep the printed pairing
URI private and enter it only into the paired local editor session.

Open an image, then choose **Select → SAM 2.1 Object…**. Paste that pairing address
and choose **Check Local SAM**. Mark foreground or choose **Draw Box** and click two
opposite corners. Background points exclude unwanted areas. **Enter Coordinates**
provides equivalent keyboard controls. Choose **Generate Preview**, compare the
available candidates, and choose **Use Selection**. Undo/Redo includes the accepted
selection. Nothing is applied while previewing.

The first request can take a few seconds while MPS initializes. Documents are
limited to 4,194,304 pixels and 8,192 pixels per side. The model can select an object
part instead of the whole object; a box and additional foreground/background points
can help. Confidence is a model estimate rather than ground-truth accuracy.

`GET /v1/sam/status` reports metadata only. `POST /v1/sam/segment` accepts a
closed, bounded `sam2-selection-v1` request. It accepts only source RGBA bytes
and normalized point/rectangle prompts. Missing dependencies, changed weights,
or a child failure report unavailable; restart the worker after correcting the
local setup.

Cancel aborts pending requests. If cancellation kills an active native computation,
the worker must be restarted before more SAM requests; it does not silently create
another process after failure. Close or source changes discard pending candidates.

The General Image planner does not yet invoke SAM autonomously. This feature creates
an ordinary editor selection for subsequent native edits. It leaves the bundled
offline LiteRT selector and the generated-Python container runtime unchanged.

The implementation uses MuggledSAM revision
`a004ffc72bde75a8a4d64573e2add06e934f40a4` with Python 3.12 and the tested PyTorch 2.13
environment. The exact checkpoint is `sam2.1_hiera_small.pt`, SHA-256
`6d1aa6f30de5c92224f8172114de081d104bbd23dd9dc5c58996f0cad5dc4d38`.
The fixed runner and its data-only protocol are governed by [ADR 0095](adr/0095-fixed-native-sam-selection.md).
