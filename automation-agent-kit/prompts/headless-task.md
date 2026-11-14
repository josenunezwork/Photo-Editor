Read automation-agent-kit/AGENT_RULES.md completely, then docs/GRAPHICS_PACK.md.
This is a local batch execution task, not a repository implementation task.
The existing input directory is supplied below. Its three PNGs are synthetic,
owned and approved for this run, with sRGB sample interpretation explicitly
approved. Sort their names. Use stable asset ids equal to each filename stem
and target id square-white. Using the shipped graphics:pack pipeline, contain-fit
each entire original frame to 800 by 800 pixels on white, without cropping or
upscaling. Compute SHA-256 of each original and write the canonical input manifest
at <OUTPUT_DIR>/input-manifest.json, with absolute input paths. Omit optional
attribution unless the operator supplies exact attribution text. Create only the
output parent; the pipeline destination <OUTPUT_DIR>/pack must not exist yet.
Run the pack and its --verify command. Do not write a replacement image pipeline.
Do not upload anything or invoke any other model, agent, image service or server.
Do not edit repository files, install packages, commit or run repository gates.
Wait for real process completion and stop every process you start before returning.
Report exact commands, exit statuses, output paths and completed/withheld counts.
If an input fails, retain its reason and continue only as the pipeline permits.
Input directory: <INPUT_DIR>
Output directory: <OUTPUT_DIR>
