# Calibration cases

Track real-world calibration samples here.

## Rules
- Do not commit personal notebook photos unless explicitly intended; this folder stores only metadata/ground truth by default.
- `prints-calibragem/` is ignored by git for raw images.
- Each case file: `tests/calibration/<id>.case.json`.
- The image never leaves the machine: the runner reads it locally, decodes it in memory and discards it.

## Runner

`npm run calibrate` executes the exact vision code embedded in `index.html`
(`detectInkBlocks` + the worker pipeline: Otsu → cleanup → polylines →
`calibrateSectors`) against `prints-calibragem/001.jpeg`, without uploading or
persisting the photo.

- With the image present, it prints ROI, ink bbox, key strokes, split and a
  PASS/FAIL line, exiting non-zero on failure.
- Without the image (CI, another machine), it skips gracefully and exits 0.
- `tests/calibration/vision.test.mjs` runs the same harness under `npm test`
  and asserts ROI/key geometry whenever the local photo is available.

The key is detected from its two ink strokes (L shape), not from projection
valleys: the drawn key is ink, so it shows up as a run, not a gap. The runner
also validated the pipeline against dimmed, low-contrast and blurred variants
of the same photo to keep everyday indoor light supported.

## Cases
- `001` (local only image): notebook photo, everyday indoor low light, expected
  result `42`. Expected geometry snapshot lives in `001.case.json`. Status:
  baseline.
