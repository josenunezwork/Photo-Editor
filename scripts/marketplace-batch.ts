// Marketplace-ready batch CLI (MKT1, `.codex/mkt1-marketplace-ready-batch.md`):
//   folder in → segment → matte → defringe → composite on exact RGB 255 → fit/centre/pad →
//   optional shadow preset → export → re-decode → check → report.json, report.csv, contact sheets.
//
// Why host `python3 -I` and not the general-image container: this is an owner-run local tool over
// owner-supplied files. Its only Python is the repository's own helper files
// (marketplaceCutoutChild.py, marketplaceCutout.py, defringeSubjectEdges.py, contactShadow.py),
// loaded by absolute path from scripts/generalImageWorker; it ingests no model-authored code. The
// container sandbox exists to confine model-written programs, so it does not apply here. `-I`
// still isolates the interpreter from the cwd, PYTHON* variables and the user site directory.
//
// Exit codes: 0 when the run completes, whatever the verdicts (report.json → summary.failed
// carries them); 2 on a usage error or a runtime error that stops the run.
import { main } from './marketplaceBatch/cli';

process.exitCode = await main(process.argv.slice(2));
