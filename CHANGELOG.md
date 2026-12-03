# Changelog

## Unreleased

- Size labels that a program wrote in pieces on one baseline, such as `Ø`, `160`, `-`, `1.0` and `%`, are joined into one line before `measure --by size` and `runs` read their size. Pieces join when they share layer, block, rotation and height, lie within 0.6 text heights of the baseline and sit at most 2.5 text heights apart along it. Repeated texts at the same point count once. Two pieces that each state a size stay two labels. The result head says how many pieces were joined, in `joined`.
- `texts --lines` prints one row per joined line, with `text`, `at`, `height`, `parts` and the `handles` of its pieces, in visual order. `--match` then searches the joined text. Without `--lines`, `texts` is unchanged.
- `runs --full` adds `label_parts`, and `runs --save` adds `label_parts`: the handles of the texts each run's labels were joined from.

## 0.2.2

- `area` returns an `areas` row for each visible closed polyline or circle, with columns `h`, `layer`, `kind`, `insert` and `area_m2`. Each row measures world XY area in square metres, including curved edges and block transforms. Holes and overlapping outlines have separate rows. Use `--all` to include hidden outlines.
- `query --full` and saved query JSON include ordered XYZ `vertices` for lines and polylines. Polylines include `closed`, and 2D polylines also carry outgoing `bulges` and a `normal`. The polyline anchor in `at` uses the transformed first vertex.
- External-reference rows in `info` and `blocks --full` add `availability` alongside `file` and `folder`. A local reference can be `present` or `missing`. Paths outside the drawing directory, symlinks and locations that cannot be checked safely report `unchecked`.
- `check` prints the complete `checks` table on stdout and exits 1 when any verdict is `fail`. Callers can still read each row's `check` and `result` on that exit.
- DWG headers from R2004 onward that declare encrypted data or properties produce exit 1 with `code: encrypted`. A recognized but truncated DWG can produce exit 1 with `code: damaged`.
- A conflicting `--units` now exits 2 with `code: usage`. When the flag matches the declared unit, `units_basis` is `file`. For a drawing with no recognized unit, supplying the flag yields `given`.
