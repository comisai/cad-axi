# Changelog

## Unreleased

### Changed output that callers read

- `measure` (every `--by`) and `runs` leave X marks at pipe ends out of lengths and runs, so lengths on a centre-line layer that holds them are shorter than in 0.2.3. A `marks` line counts them per group, `--full` adds `mark_pairs` and `--save` adds `marks`, and the help adds one line. `--keep-marks` gives the 0.2.3 lengths.

- `editable` can now be `yes` for a DWG with visual styles, xrecords, images and draw order. `editable_reason` and `would_lose` name object types the CAD library cannot read first, in plain words, and `would_lose` adds `unknown_types`. Class records count those objects in `unknown`. The verify step can fail `verify_failed` with `objects` for a changed visual style, xrecord, image object or draw-order table.

### All changes

- Revit draws a pipe that turns up or down, or ends, as an X on the centre-line layer: two equal short lines crossing at their midpoints. `measure` and `runs` counted them as pipe. They now find such crossing pairs (two LINEs on one layer, of equal length within 1 %, each under 0.5 m, midpoints within 1 % of their length, perpendicular within 3°), leave them out, and say so: `marks: 3 crossing pairs (0.9 m) left out`. `--full` lists the handles of each pair, and `--keep-marks` keeps them.

- `edit` and `convert` keep visual styles, xrecords (the extra records exporters and AutoCAD hang in dictionaries and on entities), raster images with their definitions, reactors and raster variables, and draw-order tables, so a DWG that holds them is no longer refused for them. The engine reads the content of each such object, and the check after a write compares every one, by handle, with the source: a write that changes or drops one fails `verify_failed`, with `objects`. An image's definition path is part of that content; it is never opened. A deleted entity takes its own records and its draw-order place with it. `move` now moves an image.
- They are carried between DWG files only: a DXF copy or a DXF source of them is refused with `would_lose`, as `VISUALSTYLE (in DXF)`, `XRECORD (in DXF)`, `IMAGE (in DXF)` and so on. A visual style keeps its content only within one version or between 2013 and 2018, so a copy to 2010 or earlier of a drawing that holds visual styles is refused as `VISUALSTYLE (in another version)`.
- The engine is built on ACadSharp 3.8.67 (was 3.8.35), whose DWG writer writes visual styles.
- Objects of a type the CAD library does not know, such as sun settings, section and detail view styles, or Advance Steel records, are still not carried: the library reads them without their data and does not write them. A drawing that holds them is still refused with `would_lose`, but `editable_reason` and the error now name them first, in plain words (`sun settings (SUN)`, `Advance Steel records (ASTCOUNTER, ASTDWGID)`), say that no copy can keep them, and point to the overlay, written as DWG or, with `--out <name>.dxf`, as DXF. The error adds `unknown_types`. The engine counts such objects even where no dictionary holds them, as with a sun, in its class records' `unknown`.

## 0.2.3

Not run for this release: the live test on real drawings for the release commit, and opening written files in AutoCAD or DWG TrueView with AUDIT ([releasing](docs/releasing.md)). Neither was available.

### Changed output that callers read

For callers that parse results, such as the Comis drawing skills. The details are in the list below.

- `info` always adds `cache` (`hit`, `miss` or `off`). It adds `model_views` when viewports show model space. `info --full` adds `read_notes` when the reader sent messages, and `overlaid_viewports` when two viewports print on the same place. Its second hint under `help` can differ.
- `info` unit evidence: viewport rows add `scale` and `view_box`, and the layout's paper view is found by its view centre, so which viewports count as scale evidence can differ.
- `editable` can now be `yes` for a drawing with hatches, splines or dimensions. `editable_reason` can add what only a DXF copy would drop. In a DXF source, hatches and splines are named `HATCH (in DXF)` and `SPLINE (in DXF)`, in `editable_reason` and in the `would_lose` field `first`.
- `convert` and `edit` to DXF succeed where the three default materials were the only refusal. `warnings` then has one more entry. `would_lose` can add `dxf_only`.
- `measure --by size`: `basis` has a new value, `label (leader)`, beside `label` and `none`. The `labels` line now reads `<n> sized these runs (<m> through a leader line), …`. A `joined` line appears when label pieces were joined. Sizes and the metres under each size can differ from 0.2.2 on the same drawing.
- `runs`: saved JSON adds `label_parts`, and its `basis` can be `label (leader)`. `runs --full` adds the columns `label_parts` and `basis`.
- `measure --by color` or `--by linetype` with `--group` or `--layer` names its rows `<name> · <value>`.
- `query` rows for viewports have a new `detail` text and add `scale` and `view_box`.
- `render --region` draws only what is inside the box. A `too_large` refusal adds `points`, `limit` and `suggested_regions`.
- A `.dwg` or `.dxf` file that does not start like a drawing now answers `damaged`, not `not_cad`.
- New: the command `overlap` and its code `no_overlap`; `texts --lines`; `query --match` with `match_counts`; `blocks --by family`; the `edit` operation `set_layer_props`, with `layers_changed` in the result; `diff` can report `data`.
- Reading commands now write a cache of what they read under `$XDG_CACHE_HOME/cad-axi` or `~/.cache/cad-axi`. Set `CAD_AXI_CACHE=off` to keep nothing.

### All changes

- A drawing already read is not parsed again. After a successful read the engine's records are kept in a private cache (`$XDG_CACHE_HOME/cad-axi` or `~/.cache/cad-axi`, folder 0700, entries 0600, at most 512 MB, least recently used dropped first), and the next reading command on the same file replays them and prints the same output. On an invented 10 MB DWG with 330,000 entities, a kept read took `info` from 5.0 s to 0.1 s, `blocks` from 6.7 s to 1.1 s and `layers` from 9.5 s to 2.6 s. A first read costs about what it did before.
- An entry belongs to one file path, size, modification time and SHA-256, one engine build and one way of reading (`info` reads less than `layers` does, so each parses once), so a changed file is read again. A failed read is never kept, and a damaged entry is read as missing.
- `info` adds `cache`: `hit`, `miss` or `off`. Reading commands take `--no-cache`, and `CAD_AXI_CACHE` names another folder or is `off`. `create`, `edit` and `convert` always parse the files they work from and check.
- Size labels that a program wrote in pieces on one baseline, such as `Ø`, `160`, `-`, `1.0` and `%`, are joined into one line before `measure --by size` and `runs` read their size. Pieces join when they share layer, block, rotation and height, lie within 0.6 text heights of the baseline and sit at most 2.5 text heights apart along it. Repeated texts at the same point count once. Two pieces that each state a size stay two labels. The result head says how many pieces were joined, in `joined`.
- `texts --lines` prints one row per joined line, with `text`, `at`, `height`, `parts` and the `handles` of its pieces, in visual order. `--match` then searches the joined text. Without `--lines`, `texts` is unchanged.
- `runs --full` adds `label_parts`, and `runs --save` adds `label_parts`: the handles of the texts each run's labels were joined from.
- A leader line now carries a size label to its pipe: a line, polyline or `LEADER` on the label's layer, or on a layer whose name contains it, with one end within one text height of the label and the other on or within one text height of a run. Only the far end counts. Such a run's basis is `label (leader)`, in `measure --by size`, `runs --full` and saved JSON, and the `labels` line says how many labels used a leader. Leaders are tried before the reach.
- A layer and its centre-line layer (`X` with `X-CNTR`, `X-CL` or `X-AXIS`) are one pipe drawn twice: they no longer compete for a label, and a label sizes both.
- A size label now sizes only runs drawn where it is: in the space itself, or inside the same block insert. Linework inside other inserts, such as symbols or a bound drawing, no longer takes a label or competes for it. Leader lines, and underlines and frames within a label's box, no longer compete either.
- `info` adds `model_views` when a layout has viewports onto model space, for example `3 boxes shown by viewports; 2 print on the same place as another`. A sheet exported from a building model can hold every view side by side in model space, so a whole-file total counts each repeated view again.
- `info --full` lists `overlaid_viewports`: pairs of viewports on one layout whose sheet rectangles share at least half of the larger one. A pair at one scale gives its `model_offset`, the model shift between the two views at the same sheet point.
- Viewport rows in `info`'s `unit_evidence` and in `query` add `scale` (`1:100`) and `view_box`, the model box the viewport shows as `x0,y0,x1,y1`, ready for `--region`. A twisted or non-plan view gives no box and says why.
- New `overlap <file> --region <A> --region <B>` nets a repeated view, such as a floor plan and a slab plan of one floor drawn side by side in model space. It takes the shift from two viewports that print on the same place, from `--shift`, or by a vote of equal pieces, and reports the vote. `groups` gives each layer's or `--group`'s length in A and B, the part of B within `--tolerance` (default 30 mm) of A, and `b_only`. `blocks` does the same for inserts within 50 mm; block names that end in `-<element id>-<view>`, as building-model exports write them, are matched by family, under the same rule as `blocks --by family`. `--save` writes the B-only pieces and inserts with their handles. With no shared geometry, or two shifts that fit almost as well, it exits 1 with the new code `no_overlap` instead of printing a zero.
- The layout's paper view is found by its view centre and no longer by its number. An export can number a plan view 1 and store a paper view that is not 1:1; such a plan view now counts as scale evidence, and the paper view is marked as such in `query`.
- `render --region` cuts every line, curve and outline at the box, block contents included, and keeps only texts whose insertion point is inside. `shapes` counts the cut parts. A block that spans the whole sheet no longer fills a region picture with shapes from outside it.
- `render` takes `--max-points <n>` (default and most 2,000,000). A picture over the limit is refused `too_large` with `points`, `limit` and `suggested_regions`: the drawn extents split 2 by 2, as `--region` values.
- `query --match <text>` selects inserts of every block whose name contains the text, case ignored. It repeats. With `--count`, `match_counts` gives inserts and matched names per match and region, and `block_counts` adds a row for each matched name that is inserted. `--count` now needs `--block` or `--match`.
- `blocks --by family` groups block names that end in `-<id>-<view>`, as a Revit sheet export writes them, into one row per family with inserts per view. A suffix is a view when 20 or more names share it, or when a family found that way also ends in it. The `views` table lists each view. `--full` prints the raw names.
- `measure --by color` and `--by linetype` with `--layer` or `--group` now split each layer or group, as rows named `<name> · <value>`. Before, `--by` was dropped without saying so.
- When a `--full --save` command ends in `output_too_large`, the error now adds `saved: <file> (<n> rows)`: the file was written.
- `info --full` and `check --full` add `read_notes`, the reader's messages behind `read_warnings` and the `check` warning count, with `level`, `count` and `text`. Folders in a message are cut to the last name.
- `info`'s `editable_reason` and `would_lose` now give the same count of kinds. What only a DXF copy would drop is named apart: in `editable_reason`, and in the `would_lose` field `dxf_only`.
- A file named `.dwg` or `.dxf` that does not start like a drawing now exits 1 with `code: damaged`, advising to ask for the file again, instead of `not_cad` pointing at PDF tools.
- `edit` takes a new operation, `set_layer_props`, that changes a layer's colour (1 to 255), linetype or on state: `{ "op": "set_layer_props", "name": "<layer>", "color": 1, "linetype": "<defined>", "on": false }`. It needs at least one of the three. An unknown layer name exits 1 with `code: unknown_layer`. The verify step checks that the layer has the new values, that every other layer is unchanged and that no entity changed; the result adds `layers_changed`. Every layer's linetype is now part of the edit census.
- `convert` and `edit` to DXF no longer refuse a drawing for its three default materials (Global, ByLayer and ByBlock), which every drawing from AutoCAD 2007 on holds, so a DXF copy of a drawing `create` wrote now succeeds. Other materials still refuse a DXF copy with `would_lose`, now counted without the defaults. The copy's `warnings` say how many default objects the DXF left out; CAD programs make them again on open.
- `edit` and `convert` accept drawings that hold hatches, splines and dimensions. The engine now reads their full content, so the check after a write sees a loss: every dimension point and setting, a spline's tangents, flags and knot setting, a digest of every hatch boundary edge and pattern line, and a digest of any entity's extended data. Hatches and splines are carried in DWG only. A DXF source or a DXF copy of them is refused with `would_lose`, as is a copy before 2013 of a spline that holds fit points the older format cannot keep. Most drawings saved by AutoCAD also hold other objects the writer cannot keep, and are still refused.
- `move` now shifts positions and nothing else. Before, it could change a drawing without the check seeing it: a viewport was resized, an entity with a flipped normal (mirrored content) moved the mirrored way, and centred or aligned text stayed where it was drawn. The check now compares the whole entity with what the operation should give, not one point of it.
- `move` refuses a dimension: its picture is a stored block that is not redrawn.
- `create` and the overlay take `hatch` (`loops` of straight edges; `SOLID`, `ANSI31` or `ANSI37`, with `pattern_scale` and `pattern_angle`) and `spline` (`ctrl` with optional `degree`, `knots` and `weights`, or `fit`).
- `diff` can report `data` as what changed: the extended data of an entity. A write that changes it, such as a DXF copy of an entity whose extended data points at a layer, is now refused with `verify_failed`.

## 0.2.2

- `area` returns an `areas` row for each visible closed polyline or circle, with columns `h`, `layer`, `kind`, `insert` and `area_m2`. Each row measures world XY area in square metres, including curved edges and block transforms. Holes and overlapping outlines have separate rows. Use `--all` to include hidden outlines.
- `query --full` and saved query JSON include ordered XYZ `vertices` for lines and polylines. Polylines include `closed`, and 2D polylines also carry outgoing `bulges` and a `normal`. The polyline anchor in `at` uses the transformed first vertex.
- External-reference rows in `info` and `blocks --full` add `availability` alongside `file` and `folder`. A local reference can be `present` or `missing`. Paths outside the drawing directory, symlinks and locations that cannot be checked safely report `unchecked`.
- `check` prints the complete `checks` table on stdout and exits 1 when any verdict is `fail`. Callers can still read each row's `check` and `result` on that exit.
- DWG headers from R2004 onward that declare encrypted data or properties produce exit 1 with `code: encrypted`. A recognized but truncated DWG can produce exit 1 with `code: damaged`.
- A conflicting `--units` now exits 2 with `code: usage`. When the flag matches the declared unit, `units_basis` is `file`. For a drawing with no recognized unit, supplying the flag yields `given`.
