# Changelog

## Unreleased

- `info` adds `model_views` when a layout has viewports onto model space, for example `3 boxes shown by viewports; 2 print on the same place as another`. A sheet exported from a building model can hold every view side by side in model space, so a whole-file total counts each repeated view again.
- `info --full` lists `overlaid_viewports`: pairs of viewports on one layout whose sheet rectangles share at least half of the larger one. A pair at one scale gives its `model_offset`, the model shift between the two views at the same sheet point.
- Viewport rows in `info`'s `unit_evidence` and in `query` add `scale` (`1:100`) and `view_box`, the model box the viewport shows as `x0,y0,x1,y1`, ready for `--region`. A twisted or non-plan view gives no box and says why.
- The layout's paper view is found by its view centre and no longer by its number. An export can number a plan view 1 and store a paper view that is not 1:1; such a plan view now counts as scale evidence, and the paper view is marked as such in `query`.


- `area` returns an `areas` row for each visible closed polyline or circle, with columns `h`, `layer`, `kind`, `insert` and `area_m2`. Each row measures world XY area in square metres, including curved edges and block transforms. Holes and overlapping outlines have separate rows. Use `--all` to include hidden outlines.
- `query --full` and saved query JSON include ordered XYZ `vertices` for lines and polylines. Polylines include `closed`, and 2D polylines also carry outgoing `bulges` and a `normal`. The polyline anchor in `at` uses the transformed first vertex.
- External-reference rows in `info` and `blocks --full` add `availability` alongside `file` and `folder`. A local reference can be `present` or `missing`. Paths outside the drawing directory, symlinks and locations that cannot be checked safely report `unchecked`.
- `check` prints the complete `checks` table on stdout and exits 1 when any verdict is `fail`. Callers can still read each row's `check` and `result` on that exit.
- DWG headers from R2004 onward that declare encrypted data or properties produce exit 1 with `code: encrypted`. A recognized but truncated DWG can produce exit 1 with `code: damaged`.
- A conflicting `--units` now exits 2 with `code: usage`. When the flag matches the declared unit, `units_basis` is `file`. For a drawing with no recognized unit, supplying the flag yields `given`.
