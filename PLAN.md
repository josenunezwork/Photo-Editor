# What is still open

Finished work is not listed here: [docs/README.md](docs/README.md) says where old plans are, and
[docs/adr/](docs/adr/README.md) has the decisions.

- **Text wraps in two ways.** A word that is wider than its text box breaks differently while you type and once the
  text is painted (`BreakMode` in `src/lib/text/text.ts`). One rule for both would change the size that auto-fit picks,
  so old documents would look different.
- **The layout scores do not cover the design council.** `npm run design:eval` scores layouts written by hand, because
  `src/lib/automation/studio/lab/labCouncilSeam.ts` has no recorded council to replay.
- **Very large results can only be kept smaller.** When a draft in a set is larger than the graphics chip allows, Ask
  offers **Keep Smaller Version**; the full-size original stays in Versions.
