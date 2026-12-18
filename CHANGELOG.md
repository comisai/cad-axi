# Changelog

## 0.3.1

- `edit` takes up to 20,000 operations in one file instead of 1,000. Every edit reads, writes and checks the whole drawing, so a change split into parts paid that cost once for each part. On a large drawing, an edit with thousands of operations takes about as long as one with a thousand. The help says to put all operations in one file.
- Checking many operations is faster: text changes and added entities are looked up, not searched for.

The engine is unchanged. Not run for this release: the live test (`npm run live`) on real drawings, and an AUDIT of the sample outputs in AutoCAD or DWG TrueView.

## 0.3.0

- `overlap` excludes short crossing pairs on each view just as `measure` and `runs` do. Review the saved `marks` or restore them with `--keep-marks`. This can change the inferred shift and the reported shared and unique lengths.
- `info --full` reports `source_sha256`. An edit can require this revision by including the digest beside `ops`. Editing uses a private snapshot checked against the parsed source. The output identifies both revisions.

## 0.2.9

A private real-drawing check against 0.2.8 passed: every field 0.2.8 gave for the queried inserts and counts was unchanged, apart from `detail`, which adds the box. Not run for this release: the live test (`npm run live`) on real drawings for the release commit ([releasing](docs/releasing.md)), as no private release plan was available. This release changes no writing and not the engine.

### Changed output that callers read

For callers that parse results, such as the Comis drawing skills. Only `query` changes. No field or flag is renamed or removed, and no count changes unless `--merge-overlaps` is given. The details are in the list below.

- `query` rows of inserts: `detail` ends in `box x0,y0,x1,y1`. With `--full` the box is a `box` column instead, and saved rows have `box` as four numbers, or null when the insert has none. `--full` output is longer, so a broad query can be refused `output_too_large`: narrow it, or read the file written by `--save`.
- `query` with `--count`, `--block`, `--match` or `--type INSERT`: a new line `overlaps` says whether inserts of one family cover each other, and `overlap_groups` lists them when there are any: `finding` (`duplicate`, `stacked: elevations differ`, `stacked: attributes differ` or `adjoining`), `family`, `inserts`, `blocks`, `covered`, `apart`, `handles`, `at`, `boxes` and `layers`. It prints the first 5 groups (`overlap_groups_shown`), 100 with `--full`; saved results hold every group, with the block `names`.
- `query --count`: when there are duplicates, `block_counts` and `match_counts` rows add `without_duplicates`. `inserts`, `nested` and `total` are as before.
- New flag `--merge-overlaps`, with `--count`: each duplicate group is counted once in `inserts`, `nested` and `total`, and rows add `duplicates_left_out` in place of `without_duplicates`. It is refused `too_large` when there are too many inserts to compare.
- New flag `--overlap-share <percent>`, from 50 to 100, default 80: how much of the larger box two inserts must share.

### All changes

- `query` gave insertion points only, so a caller could not tell an item drawn twice from two items, nor see that two inserts a few millimetres apart draw away from each other. Each insert now has the box it draws, and `query` reports the inserts of one family that cover each other or adjoin. Different families on one insertion point, as a Revit export draws them, are never merged.

## 0.2.8

Not run for this release: the live test (`npm run live`) on real drawings for the release commit ([releasing](docs/releasing.md)), as no private release plan was available, and an AUDIT of the sample outputs in AutoCAD or DWG TrueView. A customer plan's layout was plotted privately and compared page by page with the office's own plot; nothing from it is in this repository. Writing changes in two places, both checked by the write tests and the check after each write: a layer's plot style is now kept when a drawing is written, and `edit` moving a pattern hatch keeps its pattern.

### Changed output that callers read

For callers that parse results, such as the Comis drawing skills. No field, flag or command is renamed or removed; the changes are two new commands, `plot` and `layouts`, and their outputs. The details are in the list below.

- New command `plot <file> --layout <name> --out <file.pdf|file.svg>`: a layout drawn as its plot draws it, at paper size. Flags `--styles <folder>`, `--plot-style <file.ctb|file.stb>`, `--hide-layers <name,...>`, `--only-layers <name,...>`, `--fonts <folder>`, `--region <x0,y0,x1,y1>` (paper units), `--max-points` (default 5,000,000, at most 20,000,000), `--force`. The output gives `written`, `layout`, `page`, `page_box`, `paper_units`, `colors` (the plot style table used, `.ctb` or `.stb`, or that screen colours were used and why), `paper`, `not_plotted`, `layers_chosen` (the layers `--hide-layers` and `--only-layers` left out), `fonts` (the fonts embedded, and each font a text style names that could not be used, and why), `texts_missing_characters` (characters no font has, left out), `hatches`, `linetypes`, `transparency`, `text_backgrounds` and `not_drawn` (counts of how each was drawn, or not drawn), `lineweights` (when the layout plots none), and a `viewports` row per viewport with `id`, `scale`, `model_box`, `frozen`, `shapes`, `texts` and `state`. It refuses with `not_found` a layout the drawing does not have and a drawing with no paper layouts, with `usage` the name `Model`, with `unsupported` a viewport it cannot draw (clipped to an outline, twisted, not a plan view, perspective), and with `damaged` a named `.ctb` or `.stb` in the folder, or a `--plot-style` file, that cannot be read. A `--hide-layers` or `--only-layers` name the drawing does not have is refused with `not_found`, listing its layers; a missing `--plot-style` file with `not_found`.
- New command `layouts <file>`: a `layouts` list (`name`, `viewports`, `plot_styles`, `paper_units`, `paper`) and a `viewports` row per viewport with `layout`, `id`, `box`, `scale`, `model_box`, `frozen` and `state`.

### All changes

- A drawing edited and sent as PDF could only be drawn from model-space pictures in screen colours: `render --space <layout>` draws only paper-space entities, and the tool read only the global on, off and frozen state of layers. `plot` now draws a layout's paper space, then each viewport's model view cut to the viewport and scaled by it, leaving out the layers frozen in that viewport, the layers whose plot flag is off, and the layers off or frozen everywhere; an insert on a layer frozen in a viewport hides its contents there. Colours and lineweights go through the colour-dependent plot style table the layout names when the drawing's folder (or `--styles`) holds it; otherwise the output says screen colours were used. It never picks a table the layout does not name.
- The engine now reads each viewport's frozen-layer list, whether a viewport is off, clipped to an outline or a perspective view, the plot style table a layout names (by file name only), whether it plots with plot styles, its paper units, and the lineweight of layers and entities. The layer plot flag was already read.
- `plot` writes text in embedded fonts: the TrueType font a text style names when the drawing's folder or `--fonts` holds it and it allows embedding, else Noto Sans and Noto Sans Hebrew, which the package now carries (SIL Open Font License 1.1, credited in `NOTICE`). Hebrew and Arabic are drawn right to left, with numbers and Latin words inside them in reading order and brackets mirrored. A character no font has is left out and counted, never drawn as `?`. Texts are placed by their alignment, height and width factor, and MTEXT background masks are drawn: in the drawing's order, so a frame drawn after its text stays whole, and as wide as the text, not its wrap column.
- `plot` fills solid hatches, draws pattern hatches as their pattern lines cut to the boundary, each row's dashes staggered by the pattern's offset (brick, herringbone), and draws lines with their linetype's dashes, scaled by `LTSCALE`, the object's scale and `PSLTSCALE`. Colours follow the full AutoCAD colour index; transparency, of the object or its layer, is plotted. Raster images, wipeouts, OLE objects and underlays are counted as not drawn.
- `plot` reads named plot style tables (`.stb`) as it reads `.ctb`: each object takes the plot style its layer or itself names.
- `plot` can match an office's plot when the owner says or shows how it was made, as the drawing does not keep it: `--hide-layers` and `--only-layers` leave layers out as if frozen everywhere, and `--plot-style` applies a table the layout does not name. The output names what was applied.
- `plot` measures a layout with no page setup in the drawing's units, where it assumed inches.
- The engine, first in this change, reads each entity's and layer's plot style name, transparency, the plot settings of each layout (scale, paper size, rotation, lineweights, `PSLTSCALE`), hatch pattern lines and gradients, and MTEXT background masks. A second ACadSharp patch, `plot-styles.patch`, reads entity plot styles from DWG and layer plot styles from DXF, and keeps the layer's plot style when a drawing is written, where it wrote none ([engine/acadsharp](engine/acadsharp/README.md)).
- `edit` moving a pattern hatch wrote it with another pattern: the CAD library turned and scaled the pattern lines again and moved their spacing. A third ACadSharp patch, `hatch-transform.patch`, moves each pattern line as the hatch moves, and the check after each write now compares the pattern lines.
- `render` draws as before; the outlines it draws for each entity are now shared with `plot`.

## 0.2.7

Not run for this release: the live test (`npm run live`) on real drawings for the release commit ([releasing](docs/releasing.md)). No private release plan was available. The memory and time limits were measured on made-up drawings under gVisor ([engine proof §7](docs/engine-proof.md#7-memory-and-time-limits-under-gvisor)). Drawings are written as before; only the error a write gives when memory runs out changes.

### Changed output that callers read

For callers that parse results, such as the Comis drawing skills. No field or flag is renamed or removed, but one error code is split: a caller that handles `too_large` should also handle `out_of_memory`. The details are in the list below.

- New error code `out_of_memory`, in place of `too_large`, when a read needs more memory than the engine may use. It is also given, in place of `engine_failed`, when the system stops the engine for lack of memory. It has a new field, `memory_limit`: the engine's heap in bytes. The message says to run large drawing reads one at a time, never several at once. Exit code 1, as before.
- `too_large` now means only the size or entity cap, or a picture or array over its limit. It is no longer given for memory.
- The engine's time limit is now 600 s by default, where it was 120 s. With `COMIS_DEADLINE` set, the engine runs until the deadline, at most an hour, where it stopped at 120 s before. A read that ran out of time was refused `timed_out` at 120 s; it can now run on.
- New flag `--time-limit <seconds>`, on every command that starts the engine: a whole number from 1 to 3600, default 600. It can only shorten a `COMIS_DEADLINE`. A value outside the range exits with a usage error.

### All changes

- The engine now runs under an address-space limit (`RLIMIT_AS`) of its heap, an eighth more and 256 MiB, besides its heap cap of 60% of the container's memory. It bounds everything the engine maps, so an over-large read fails alone with `out_of_memory` instead of taking memory from the rest of the container. gVisor enforces the limit. The collector's reservation is set to the heap, so it fits ([engine proof §7](docs/engine-proof.md#7-memory-and-time-limits-under-gvisor)).
- The engine now writes its last error record when memory runs out partway through a record. Before, it could stop with no record, read as `engine_failed`. It also writes standard output as a plain file, not as the console, whose set-up needs memory at the first write.
- The engine's time limit was 120 s even when `COMIS_DEADLINE` was later, and a large drawing under gVisor can need more. With `COMIS_DEADLINE` set the engine now runs until the deadline, at most an hour. Without it the limit is 600 s. A read that just fits a 5.5 GiB workbench took 177 s under gVisor. `--time-limit` sets the limit, and can only shorten a deadline.

## 0.2.6

A private real-drawing check against 0.2.5 passed: on drawings without an array insert, every call gave byte for byte what 0.2.5 gave, apart from the version. Its drawings hold no array insert, so the array counting is covered by the tests only. Not run for this release: the live test (`npm run live`) on real drawings for the release commit ([releasing](docs/releasing.md)). No private release plan was available. This release changes no writing.

### Changed output that callers read

For callers that parse results, such as the Comis drawing skills. No field or flag is renamed or removed. A drawing without an array insert is answered as 0.2.5 answered it, unless `--nested` is given. The details are in the list below.

- New flag `--nested`, on `query --count` and `blocks`. A drawing that holds an array insert anywhere gets the same output without it.
- `query --count` with nested counts: `block_counts` and `match_counts` rows add `nested` (inserts inside other blocks) and `total`. The number to report for how many are drawn is `total`; `inserts` counts only those stored in the space. A matched name that is drawn only inside blocks has a row, with `inserts: 0`. A `counted` line appears when any row has `nested`. These rows make `--full` output longer, so a broad `--match` can be refused `output_too_large`: narrow it, or read the file written by `--save`.
- `blocks` (also `--by family`) with nested counts: rows add `in_model`; the column and a `counted` line show only when it differs from `inserts` for some row.
- `query --count` and `blocks`: `inserts` counts an array as columns x rows.
- `query` without `--count`: an array insert stays one row. Its `detail` adds the columns and rows, saved rows add `array`, `instances` and `points`, and an `instances` line appears. `--region` now matches it when any of its places lies in the box.
- `overlap`: each place of an array is one insert, so `inserts_a`, `inserts_b`, `shared`, `b_only`, the `summary` and the shift vote can differ. Saved `b_only_inserts` of an array add `column` and `row`, and share its `h`. In a drawing with an array insert, an `unnamed` line appears when a region holds inserts of unnamed blocks that hold inserts.
- `texts` and everything that reads labels (`measure --by size`, `runs`, `area --rooms`, `render`): an array insert's attributes show at each of its places.

### All changes

- An array insert (an INSERT with columns and rows, a MINSERT) was counted once by `blocks`, `query --count` and `overlap`, and its attributes were read once. A bench drawing with six basins inside bathroom blocks and a 2 x 3 array of basins answered 7 for 12. It now counts as columns x rows, each at its own place, mirrored, turned and nested ones included.
- `query --count` can also count the inserts inside other blocks, which includes the items of an associative array whose items are blocks. It does so with `--nested`, or in a drawing that holds an array insert.

## 0.2.5

A private real-drawing check passed. Not run for this release: the live test (`npm run live`) on real drawings for the release commit ([releasing](docs/releasing.md)). No private release plan was available. This release changes no writing.

### Changed output that callers read

For callers that parse results, such as the Comis drawing skills. Only `overlap` changes. The details are in the list below.

- `overlap` can now group per-view block names on a drawing with fewer than 20 names per view. Its `blocks` rows then name the family, with `blocks_by`, where they named each block before, and `b_only` inserts that were counted twice are now `shared`. The shift vote counts those inserts too, so `shift_basis` can give a higher count. Saved `b_only_inserts` add `family`. The `summary` insert count follows the new `b_only`. Because the vote counts more inserts, a call without `--shift` can differ in which shift it finds and in whether it is refused `no_overlap`; one refused before for too few matches can now give a result. On a larger drawing, a name that the 20-name rule left whole can now be grouped too.

### All changes

- `overlap` matched per-view block names only when 20 or more names ended in the same view, so on a small two-view drawing every insert of view B looked missing from view A, and adding `b_only` counted it twice. It now also groups a family when its names inserted in region A and in region B read `<family>-<id>-<view>` with different views, where the id is `V` and digits or four digits or more. Inserts still match only within 50 mm after the shift. Names that `blocks --by family` already groups are read as before, and that command is unchanged.

## 0.2.4

Not run for this release: the live test on real drawings for the release commit, and opening written files in AutoCAD or DWG TrueView with AUDIT ([releasing](docs/releasing.md)). Neither was available.

### Changed output that callers read

For callers that parse results, such as the Comis drawing skills. The details are in the list below.

- `area` has new flags: `--rooms`, `--walls`, `--tags`, `--match` and `--region`, with a new list `rooms`. Without `--rooms` its output is unchanged, and `--walls`, `--tags`, `--match` and `--region` are refused.
- `measure` (every `--by`) and `runs` leave X marks at pipe ends out of lengths and runs, so lengths on a centre-line layer that holds them are shorter than in 0.2.3. A `marks` line counts them per group, `--full` adds `mark_pairs` and `--save` adds `marks`, and the help adds one line. `--keep-marks` gives the 0.2.3 lengths.
- `editable` can now be `yes` for a DWG with visual styles, xrecords, images and draw order. `editable_reason` and `would_lose` name object types the CAD library cannot read first, in plain words, and `would_lose` adds `unknown_types`. Class records count those objects in `unknown`. The verify step can fail `verify_failed` with `objects` for a changed visual style, xrecord, image object or draw-order table.
- `editable` can now be `yes` for a DWG holding objects of types the CAD library cannot read, such as sun settings, view styles and Advance Steel records. A copy of such a drawing to DXF or to another version is refused with new wording: `a DXF copy would not keep … objects the CAD library cannot read: …; write a DWG instead`, or `… which only a DWG copy of its own version keeps: …; write a DWG of its own version instead, with --as <version>`. `would_lose` then has `unknown_types` there too, and its `dxf_only` can name them. The `verify_failed` message counts them among the records changed or lost.
- Engine records (`read`): class records add `live`, the objects of the class the drawing holds, and `raw`, those kept as read; object records add `raw`; `content` records add one per object kept as read, with `raw: true`, a digest of its bytes in `sig`, and `miss` when it refers to handles the drawing does not hold.
- With ACadSharp 3.8.67 the reader can send fewer messages for the same file: `info`'s `read_warnings` and the warning count in `check` can be lower than in 0.2.3, and a drawing with none no longer gets the `check --full` hint. `version` names the new ACadSharp version.

### All changes

- `area --rooms --walls <layer>… --tags <layer>… [--match] [--region]` measures rooms that no outline draws, only wall lines: a sheet exported from a building model often holds only wall faces, door sills, floor edges and room names. The wall lines are noded into faces; a face under 0.5 m² or 0.3 m wide is dropped, so the band between a wall's two faces is never a room, and an island such as a column is taken off. Each room name, joined from its pieces and from lines stacked in one face, gets one row: the face's area, `basis: walls`, `face: clear` (inside walls drawn by both faces) or `drawn line`, and its box, or `area_m2: null` with `no closed face` or `open to <other name>`. Rooms are never summed into a floor total.
- Revit draws a pipe that turns up or down, or ends, as an X on the centre-line layer: two equal short lines crossing at their midpoints. `measure` and `runs` counted them as pipe. They now find such crossing pairs (two LINEs on one layer, of equal length within 1 %, each under 0.5 m, midpoints within 1 % of their length, perpendicular within 3°), leave them out, and say so: `marks: 3 crossing pairs (0.9 m) left out`. `--full` lists the handles of each pair, and `--keep-marks` keeps them.

- `edit` and `convert` keep visual styles, xrecords (the extra records exporters and AutoCAD hang in dictionaries and on entities), raster images with their definitions, reactors and raster variables, and draw-order tables, so a DWG that holds them is no longer refused for them. The engine reads the content of each such object, and the check after a write compares every one, by handle, with the source: a write that changes or drops one fails `verify_failed`, with `objects`. An image's definition path is part of that content; it is never opened. A deleted entity takes its own records and its draw-order place with it. `move` now moves an image.
- They are carried between DWG files only: a DXF copy or a DXF source of them is refused with `would_lose`, as `VISUALSTYLE (in DXF)`, `XRECORD (in DXF)`, `IMAGE (in DXF)` and so on. A visual style keeps its content only within one version or between 2013 and 2018, so a copy to 2010 or earlier of a drawing that holds visual styles is refused as `VISUALSTYLE (in another version)`.
- The engine is built on ACadSharp 3.8.67 (was 3.8.35), whose DWG writer writes visual styles.
- `edit` and `convert` keep objects of the types the CAD library does not read, such as sun settings, section and detail view styles, cell style maps and Advance Steel records, so a DWG that holds them is no longer refused for them when the copy is a DWG of its own version (`--as` with that version; the default stays 2018). The engine is built on ACadSharp 3.8.67 with a small patch (`engine/acadsharp/`, offered to ACadSharp) that keeps each such object as the bytes it was read with, its class number as read, and a sun with the viewport or view that holds it. The check after a write compares each one's bytes, and that what it refers to is still there; a deleted entity takes the objects that hang on it. A real 2018 drawing exported from a building model, refused before, is now edited and read back with each such object unchanged; LibreDWG 0.14 reads the copies in CI.
- A copy to DXF or to another version cannot carry them, and is refused with `would_lose` naming them in plain words. Such objects from a DXF file, or that the engine could not keep, are still refused for every copy, with the earlier wording and the overlay as the way out.
- The check after a write counts a class by the objects the drawing holds, not the number its file states, which AutoCAD can leave counting objects since erased; such a drawing's edit is no longer failed for a class it did not lose.
- Building the engine now starts with `node scripts/fetch-acadsharp.mjs`, which fetches ACadSharp's source at its pinned commit and applies the patch (CONTRIBUTING.md).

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
