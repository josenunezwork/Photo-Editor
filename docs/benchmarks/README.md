# Benchmarks

These documents define deterministic task-success measurements and their claim boundaries. They
describe an evaluation instrument, not a release gate, acceptance threshold, or general
model-quality score.

| File | What it is |
| --- | --- |
| [agent-task-success/README.md](agent-task-success/README.md) | Defines the Agent Task-Success Benchmark's scope, claim boundaries, staged roadmap, and committed deterministic baseline. |
| [agent-task-success/schema.md](agent-task-success/schema.md) | Defines the fail-closed V1 scoreboard grammar, canonical form, row fields, and result fields. |
| [project-hub-thumbnails.md](project-hub-thumbnails.md) | Measures Project Hub load and thumbnail sharpening with large photos before and after off-thread rendering. |

The committed data for the deterministic baseline is
[`agent-task-success/scoreboard.v1.json`](agent-task-success/scoreboard.v1.json); its Git commit,
not an embedded timestamp, records chronology.
