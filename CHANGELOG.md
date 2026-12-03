# Changelog

## Unreleased

- `info` adds `model_views` when a layout has viewports onto model space, for example `3 boxes shown by viewports; 2 print on the same place as another`. A sheet exported from a building model can hold every view side by side in model space, so a whole-file total counts each repeated view again.
- `info --full` lists `overlaid_viewports`: pairs of viewports on one layout whose sheet rectangles share at least half of the larger one. A pair at one scale gives its `model_offset`, the model shift between the two views at the same sheet point.
- Viewport rows in `info`'s `unit_evidence` and in `query` add `scale` (`1:100`) and `view_box`, the model box the viewport shows as `x0,y0,x1,y1`, ready for `--region`. A twisted or non-plan view gives no box and says why.
- New `overlap <file> --region <A> --region <B>` nets a repeated view, such as a floor plan and a slab plan of one floor drawn side by side in model space. It takes the shift from two viewports that print on the same place, from `--shift`, or by a vote of equal pieces, and reports the vote. `groups` gives each layer's or `--group`'s length in A and B, the part of B within `--tolerance` (default 30 mm) of A, and `b_only`. `blocks` does the same for inserts within 50 mm; block names that end in `-<element id>-<view>`, as building-model exports write them, are matched by family, under the same rule as `blocks --by family`. `--save` writes the B-only pieces and inserts with their handles. With no shared geometry, or two shifts that fit almost as well, it exits 1 with the new code `no_overlap` instead of printing a zero.
- The layout's paper view is found by its view centre and no longer by its number. An export can number a plan view 1 and store a paper view that is not 1:1; such a plan view now counts as scale evidence, and the paper view is marked as such in `query`.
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
