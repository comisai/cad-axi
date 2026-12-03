# Changelog

## Unreleased

- Size labels that a program wrote in pieces on one baseline, such as `Ø`, `160`, `-`, `1.0` and `%`, are joined into one line before `measure --by size` and `runs` read their size. Pieces join when they share layer, block, rotation and height, lie within 0.6 text heights of the baseline and sit at most 2.5 text heights apart along it. Repeated texts at the same point count once. Two pieces that each state a size stay two labels. The result head says how many pieces were joined, in `joined`.
- `texts --lines` prints one row per joined line, with `text`, `at`, `height`, `parts` and the `handles` of its pieces, in visual order. `--match` then searches the joined text. Without `--lines`, `texts` is unchanged.
- `runs --full` adds `label_parts`, and `runs --save` adds `label_parts`: the handles of the texts each run's labels were joined from.
- A leader line now carries a size label to its pipe: a line, polyline or `LEADER` on the label's layer, or on a layer whose name contains it, with one end within one text height of the label and the other on or within one text height of a run. Only the far end counts. Such a run's basis is `label (leader)`, in `measure --by size`, `runs --full` and saved JSON, and the `labels` line says how many labels used a leader. Leaders are tried before the reach.
- A layer and its centre-line layer (`X` with `X-CNTR`, `X-CL` or `X-AXIS`) are one pipe drawn twice: they no longer compete for a label, and a label sizes both.
- A size label now sizes only runs drawn where it is: in the space itself, or inside the same block insert. Linework inside other inserts, such as symbols or a bound drawing, no longer takes a label or competes for it. Leader lines, and underlines and frames within a label's box, no longer compete either.
- `render --region` cuts every line, curve and outline at the box, block contents included, and keeps only texts whose insertion point is inside. `shapes` counts the cut parts. A block that spans the whole sheet no longer fills a region picture with shapes from outside it.
- `render` takes `--max-points <n>` (default and most 2,000,000). A picture over the limit is refused `too_large` with `points`, `limit` and `suggested_regions`: the drawn extents split 2 by 2, as `--region` values.
- `query --match <text>` selects inserts of every block whose name contains the text, case ignored. It repeats. With `--count`, `match_counts` gives inserts and matched names per match and region, and `block_counts` adds a row for each matched name that is inserted. `--count` now needs `--block` or `--match`.
- `blocks --by family` groups block names that end in `-<id>-<view>`, as a Revit sheet export writes them, into one row per family with inserts per view. A suffix is a view when 20 or more names share it, or when a family found that way also ends in it. The `views` table lists each view. `--full` prints the raw names.

## 0.2.2

- `area` returns an `areas` row for each visible closed polyline or circle, with columns `h`, `layer`, `kind`, `insert` and `area_m2`. Each row measures world XY area in square metres, including curved edges and block transforms. Holes and overlapping outlines have separate rows. Use `--all` to include hidden outlines.
- `query --full` and saved query JSON include ordered XYZ `vertices` for lines and polylines. Polylines include `closed`, and 2D polylines also carry outgoing `bulges` and a `normal`. The polyline anchor in `at` uses the transformed first vertex.
- External-reference rows in `info` and `blocks --full` add `availability` alongside `file` and `folder`. A local reference can be `present` or `missing`. Paths outside the drawing directory, symlinks and locations that cannot be checked safely report `unchecked`.
- `check` prints the complete `checks` table on stdout and exits 1 when any verdict is `fail`. Callers can still read each row's `check` and `result` on that exit.
- DWG headers from R2004 onward that declare encrypted data or properties produce exit 1 with `code: encrypted`. A recognized but truncated DWG can produce exit 1 with `code: damaged`.
- A conflicting `--units` now exits 2 with `code: usage`. When the flag matches the declared unit, `units_basis` is `file`. For a drawing with no recognized unit, supplying the flag yields `given`.
