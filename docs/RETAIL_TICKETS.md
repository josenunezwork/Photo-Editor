# Local internal SKU shelf tickets

This local job makes ordinary Code 128 B internal SKU tickets from a UTF-8 CSV and one supplied static TrueType font. It does not assign identifiers or infer a product identifier from digits. The operator is responsible for the accuracy and permitted use of every source value.

For a later price or assortment change, use [Replacement Shelf Tickets](RETAIL_REPRINTS.md) to compare the two approved editions and review the cards to replace or pull.

Use Node 24 and the installed, pinned Chromium. CSV headers must be exactly `id,sku,product,price`, in that order. Values are literal strings, including currency marks and leading zeroes. IDs must be unique safe ASCII identifiers. SKUs contain 1–10 printable ASCII characters, with no slash or leading/trailing space. Identical SKU, product and price on distinct IDs make separate cards. Conflicting product or price for the same SKU holds every related row. Unrenderable, empty, unsupported or oversized values are held; the job never shortens or narrows text. Malformed CSV and unsupported fonts stop the job. The limits are 1 MiB of CSV, 8 MiB of font, 300 rows, 20 pages and 10 minutes per invocation. A field over 256 characters is held. No network service is contacted.

```sh
npm run retail:tickets -- prepare --csv /path/items.csv --font /path/face.ttf --out /path/new-preparation
npm run retail:tickets -- review --plan /path/new-preparation/plan.json
npm run retail:tickets -- run --plan /path/new-preparation/plan.json --approve SHA256 --out /path/new-delivery
npm run retail:tickets -- verify --out /path/new-delivery --approve SHA256
```

Preparation refuses a PDF if any row is held. After checking the report, add `--allow-held` to prepare an explicitly eligible-only edition in a new directory; each held row and reason remains in the report. An empty edition is refused. Review opens no files automatically: open the displayed `public/review.html`, examine the actual prepared PDF and the review page table mapping every source row to its page and cell or holds, and retain the displayed approval SHA256 separately. `review` is read-only. `run` requires that SHA, checks original CSV and font plus implementation and Node version, and copies the exact approved files into a fresh delivery directory. The completion marker is written last after checking the exact delivery inventory; the completed folder is checked again. `verify` requires the independently retained approval and checks the actual delivery bytes and exact inventory. The exact public inventory is `tickets.pdf`, `report.json`, `proof.json`, `review.html`, and `manifest.json`; a completed delivery has those five files plus `completed.json`. Extra entries, including hidden files and directories, are refused without removing them. It does not scan a barcode. Incomplete directories should be discarded; existing output is never replaced. The preparation root contains private source paths in `plan.json`; share only its `public` folder or the completed delivery.

Print on US Letter at **Actual Size / 100%**. Turn off fit-to-page, scaling, headers and footers. Measure the top margin line: it must be exactly 1 inch (25.4 mm). The page is 612 × 792 pt, with 36 pt margins and 15 cards arranged in three 180 pt columns and five 144 pt rows. Cut on the light card outlines. Bars are black vector rectangles on white, X = 0.96 pt (four pixels at 300 dpi, eight at 600 dpi), height 36 pt, with at least 10 modules of blank quiet zone on both sides. Physical printer, paper, scanner and point-of-sale compatibility require local testing; this job does not certify a hardware grade.

Coordinates below are points measured from each card's upper-left corner. Text sizes are fixed; the complete advance, ink and line bounds must fit. A partial last sheet leaves unused cells empty.

| Content | X | Y | Available width | Available height | Type size |
| --- | ---: | ---: | ---: | ---: | ---: |
| Product | 9.6 | 9.6 | 160.8 | 28 | 11 |
| Literal price | 9.6 | 36 | 160.8 | 40 | 22 |
| Human-readable SKU | 9.6 | 124 | 160.8 | 18 | 10 |
| Barcode white region | 9.6 | 84 | 160.8 | 36 | — |

The first bar starts at X = 19.2 pt. A payload of `n` characters uses `11n + 35` symbol modules; including the two minimum quiet zones requires `(11n + 55) × 0.96 pt`. Ten characters require 158.4 pt, so longer payloads are held. Bar height is 12.7 mm, or 150 pixels at 300 dpi and 300 pixels at 600 dpi. These are the internal ticket house rules, with no GS1 product or verification-grade claim. The checked-in symbol table is attributed to [JsBarcode 3.12.1](https://github.com/lindell/JsBarcode/blob/v3.12.1/src/barcodes/CODE128/constants.js); its MIT notice is retained beside the encoder.

The supplied font must pass the existing static TrueType, glyph, shaping and exact-face checks. The bounded text repertoire includes printable ASCII, supported Latin characters through U+017F, selected typographic quotes/dashes, and the euro sign; coverage in the selected font is still required. Complex scripts, emoji, controls and font fallback are held. Fonts are embedded in the PDF; source font files are not copied into the shareable folder.

For local regression checks, use `RETAIL_TEST_FONT=/path/face.ttf node --test scripts/retailTickets/cli.test.mjs` in a Node 24 shell. Without that explicitly supplied font the integration test is skipped. Independent qualification uses an external decoder on rasterized saved PDF cells at 300 and 600 dpi; it is separate from the portable production commands and is not a claim that an operator invocation ran a scanner. Keep the approved SHA256 outside the delivery: the hash binding detects changes against that trusted value, not wholesale replacement of both the delivery and its supposed approval.
