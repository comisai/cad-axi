# Recipes

Questions a worker asks about a drawing, and the commands that answer them. Each recipe runs in a test (`test/contract/recipes.test.ts`) on the sample drawing, `plan.dwg`, which the tests draw themselves.

## What is this drawing?

```sh
cad-axi info plan.dwg
```

Read `declared_units` first. When it says `not stated`, compare a dimension's drawn length with its text and check the reference scales in `unit_evidence`. A reference scaled by 100 implies centimetres in the host if the reference is drawn in metres. Confirm the unit when the evidence is inconclusive or conflicts, then pass it with `--units`.

`cad-axi query <file> --space all --type DIMENSION --type VIEWPORT --type INSERT` shows the underlying entities and handles. INSERT rows show the block name and X, Y and Z scale in `detail`. Use `--full` for separate fields or `--save` for each scale as an array of three numbers. Read `vertical_products` and `opaque` to check whether the owner needs to send an "Export to AutoCAD" copy for objects the tool cannot read.

Read `xrefs` for each external reference's block name, filename and folder relative to the host drawing. A folder of `.` means the host folder. Read `availability` for a local reference: `present` or `missing`. Paths outside the drawing folder, symlinks and inaccessible paths report `unchecked`. Takeoffs use only the host geometry, even when a reference is present. Use `--full` for the complete list within the output limit.

## Which views does the sheet hold?

```sh
cad-axi info plan.dwg --full
```

A sheet exported from a building model can hold every view placed on it side by side in model space: plans, sections and details. `model_views` counts the model boxes the layout viewports show. Read each viewport's `scale` and `view_box` in `unit_evidence.viewports`, and pass a plan's box to `--region` to measure that view alone. `overlaid_viewports` names viewports that print on the same place, such as a floor plan and a slab plan of one floor, with the model offset between them: most of their items are the same items, so never add the two views.

First check the excluded marks. The saved `marks` list identifies each pair and view. Inspect the handles. If they draw real geometry, repeat `runs`, `measure` and `overlap` with `--keep-marks`. Use the same layer and region throughout. Test a tighter tolerance if separate lines lie near each other.

Net two such views with `cad-axi overlap <file> --region <view A box> --region <view B box> --layer <pipe layer> --save b-only.json`. The shift comes from the viewports, from `--shift dx,dy`, or from a vote of equal pieces. Count view A whole and add only each row's `b_only`. `blocks` matches inserts by family when block names end in the element id and the view, as in `<family>-<id>-<view>`. These are the names `blocks --by family` groups and, on a drawing too small for that, a family whose names in region A and in region B end in different views, with an id of `V` and digits or four digits or more. Other names are compared whole, so check that `blocks` has no pair of rows, one only in A and one only in B, for what is one item. A `no_overlap` refusal means the views share nothing at that shift, or two shifts fit almost as well: check the regions or give `--shift`.

## Which layers hold pipe, and how much?

```sh
cad-axi layers plan.dwg
cad-axi measure plan.dwg --layer SAN --layer RAIN
```

`in_blocks` is the part drawn inside block inserts, such as fittings. Layers that are off or frozen are left out and counted in `left_out`; `--all` includes them.

`length_mode` reports plan (XY) by default. Use `--3d` when the task calls for sloped lengths or vertical rises. `z_span` gives the elevation spread in drawing units, and `z_dominant_entities` counts entities whose own Z span is more than ten times their XY length.

To split each layer or group by colour or linetype, add `--by color` or `--by linetype`. Each row is then named `<layer or group> · <colour number or linetype>`:

```sh
cad-axi measure plan.dwg --by color --layer SAN --layer RAIN
```

## Leave the legend out

The legend often holds sample lines on pipe layers. Measure only the plan's area:

```sh
cad-axi measure plan.dwg --region -1000,-8000,45000,45000
```

## Length by pipe size

```sh
cad-axi measure plan.dwg --by size --layer SAN --layer RAIN --layer F --layer CW
cad-axi runs plan.dwg --layer F --layer CW
```

A tag set away from its pipe sizes it through a leader line on the tag's layer; those rows read `label (leader)`. Measure the centre-line layer where a pipe is drawn by its two edges and a centre line.

Some programs, Revit among them, draw a pipe that turns up or down, or ends, as an X on the centre-line layer: two equal lines under 0.5 m crossing at their midpoints. `measure` and `runs` leave each such pair out of lengths and runs and say so in `marks`, for example `3 crossing pairs (0.9 m) left out`. `--full` lists the handles of each pair under `mark_pairs`, and `--save` writes them under `marks`. Pass `--keep-marks` to count them as pipe.

A label with a system code, such as `F-Ø3"`, sizes only runs of the group with that code. A label as close to two groups' runs sizes neither. An unlabelled run stays unsized: read it on the drawing; never guess.

## Systems that span several layers

```sh
cad-axi measure plan.dwg --group drainage=SAN+RAIN --group fire=F
```

## Find a label, a block or an entity

```sh
cad-axi texts plan.dwg --match "%%c|Ø"
cad-axi blocks plan.dwg
cad-axi query plan.dwg --block HEAD --limit 3
```

Some programs write a tag in pieces: `Ø`, `160`, `-`, `1.0`, `%`. Read them joined, one row per line, with the handles of the pieces:

```sh
cad-axi texts plan.dwg --lines --match "Ø ?160"
```

`measure --by size` and `runs` join the pieces the same way before they read a size, and say how many they joined in `joined`.

Text is shown decoded, with MTEXT codes removed. Use `--full` to see the raw text alongside the `keyboard` or `dos-hebrew` decoding rule when one applies.

## Count several blocks in one read

```sh
cad-axi query plan.dwg --count --block HEAD --block PIPEBLK --region -1000,-8000,45000,45000 --region 45000,-8000,65000,45000 --save counts.json
```

Read `block_counts` for one row per named block in each region, including zero counts. Without regions, the counts cover the selected space. Each row's `inserts` counts those stored in the space itself. Add `--nested` for two more counts: `nested`, those inside other blocks inserted there, at any depth, and `total`, the two together. A drawing that holds an array insert gives them without being asked. Ask for them and report `total` for how many fixtures or parts are drawn: a WC inside each of six bathroom blocks is six in `nested`. An array insert counts as columns x rows, and each of them is placed at its own point, which must be on or inside the box. An insert in overlapping regions contributes to each region. `--layer` keeps what is drawn on that layer, where a nested insert on layer `0` takes the layer of the insert around it; layers that are off or frozen are counted unless left out this way.

An associative array (the ARRAY command) is stored as an insert of an unnamed block holding one insert per item, so items that are blocks are counted in `nested` (give `--nested`: an associative array is not an array insert). Items that are plain lines or circles are not block references and are not counted. This was checked on a made-up drawing of that shape, not on an array saved by AutoCAD, so compare the count with a render.

A sheet exported from Revit names one block per element type and view, such as `Drain - Type A-1001-PLAN`. Count a type by part of its name, one view at a time:

```sh
cad-axi blocks plan.dwg --by family
cad-axi query plan.dwg --count --match "Drain - Type A" --region 0,0,40000,30000
```

`blocks --by family` strips a trailing `-<id>-<view>` from each name. A suffix is a view when 20 or more names share it; other suffixes of a family found that way are views too. `views` lists each view, and each family row gives its inserts per view. It is a guess from names, so check the raw names with `--full`. `query --count --match` gives `match_counts`, a total per match and region (`inserts`, and with the nested counts `nested` and `total`; `blocks` counts the names with `inserts`), and a `block_counts` row for each matched name that is counted. Two views of the same floor often print on the same spot on the sheet, so count each view's region, not the whole space.

### Two inserts, or one item drawn twice?

```sh
cad-axi query plan.dwg --count --block HEAD --save heads.json
cad-axi query plan.dwg --count --block HEAD --merge-overlaps --overlap-share 90
```

Insertion points do not say. A Revit export can draw different items from one insertion point, and a block can draw away from its own. So `query` compares the box each insert draws, and lists in `overlap_groups` the inserts of one family that cover each other or touch in line:

| `finding` | What it means | `--merge-overlaps` |
|---|---|---|
| `duplicate` | The boxes share 80% or more of the larger one (`--overlap-share`), at one elevation, with equal attribute values | Counts the group once |
| `stacked: elevations differ` | They cover each other as much, at different elevations | Counts all |
| `stacked: attributes differ` | They cover each other as much, with different attribute values, such as their own marks | Counts all |
| `adjoining` | In line, and touching, partly over each other, or apart by no more than a fifth of their width | Counts all |

Each group gives its `family`, how many `inserts` and block names (`blocks`) it holds, `covered` (the least percentage two of them share), `apart` (the most their insertion points are apart, in drawing units), and the `handles`, `at`, `boxes` and `layers` of its inserts. A nested insert's handle is `<outer insert>/<insert>`, and an instance of an array ends in `[column,row]`. The output shows the first groups; `--save` holds them all.

By default every insert is counted, and `without_duplicates` says what the count would be with each duplicate group counted once. A duplicate is a candidate, not a verdict: a section, or a plan exported flat, draws items behind or above one another on one place. Adjoining inserts are a question too: two lengths of one channel are one drain on the schedule, and two basins side by side are two. Read the labels beside them, or render the region.

Names are one family when they differ only by an element id (`V` and digits, or five digits or more) as in `Drain - Type A-1234567-PLAN`, and by the view when 20 or more names share it. Every other name is a family of its own, so `Valve-2000-PLAN` and `Valve-3000-PLAN` are never merged.

### The inserts themselves

Omit `--count` to extract the matching insert rows. Each matching entity appears once across all the regions. These are the inserts stored in the space itself. An array insert is one row: its `detail` gives the columns and rows, and `--save` or `--full` adds `instances` (how many, or how many lie in the regions) and `points` (where each is). `cad-axi blocks plan.dwg` counts references stored anywhere, block definitions included, so its `inserts` is not a count of what is drawn; with `--nested`, or when the drawing holds an array insert, it adds `in_model`, how many model space shows, if the two differ. Use `--save` to keep the complete result while `--limit` controls what prints.

## Look at it

```sh
cad-axi render plan.dwg --out plan.svg --layer SAN --layer RAIN
```

A sheet exported from Revit often holds every view side by side in model space, with each linked model bound as one block at 0,0. Draw one view at a time with `--region`: the picture cuts every line at the box, block contents included. When the whole space is too large to draw, the `too_large` answer lists `suggested_regions`; draw one of them.

```sh
cad-axi render plan.dwg --out view.svg --region 0,0,40000,30000
```

## Plot a sheet as its plot draws it

To send a sheet as PDF, plot the layout, not pictures of model space: the plot keeps each viewport's scale, cut and frozen layers, leaves out layers that do not plot, uses the layout's `.ctb` or `.stb` when it is in the drawing's folder, and embeds fonts for the text, Hebrew included.

```sh
cad-axi layouts plan.dwg
cad-axi plot plan.dwg --layout Sheet --out sheet.pdf
```

Check `colors` before sending: it names the plot style table used, or says screen colours were used and why (no table named, or the named table not in the folder). If the office keeps its tables elsewhere, add `--styles <folder>`; if it keeps the text styles' TrueType fonts elsewhere, add `--fonts <folder>`. Check `fonts` and `texts_missing_characters` too: they name the fonts replaced and count characters no font could draw. `not_drawn` counts what the plot leaves out, such as raster images.

To match a PDF the office plotted before, ask which layers it hid and which plot style table it used, or compare the two: the drawing does not keep either. Then plot with `--hide-layers <name,...>` (or `--only-layers <name,...>`) and `--plot-style <file.ctb>`. Layer names are exact; `cad-axi layers <file>` lists them. `layers_chosen` and `colors` in the result say what was applied. `not_plotted` names the layers left out everywhere, and each `viewports` row the layers frozen in that viewport.

## Mark up a drawing without touching it: the overlay

Write the markup as a new drawing in the source's units, layers and coordinates. The owner inserts it over their own drawing. The `layers` result reports how many layers the new file actually contains, including layer `0`.

```sh
cad-axi create --spec markup.json --like plan.dwg --out markup.dwg
```

with `markup.json`:

```json
{ "entities": [
  { "kind": "polyline", "layer": "SAN", "pts": [[0, 0], [6000, 0]] },
  { "kind": "text", "layer": "NOTES", "at": [0, 300], "height": 250, "value": "check this run" }
] }
```

A markup can also fill an area or draw a curve:

```json
{ "entities": [
  { "kind": "hatch", "pattern": "ANSI31", "pattern_scale": 50,
    "loops": [[[0, 0], [2000, 0], [2000, 1000], [0, 1000]]] },
  { "kind": "spline", "fit": [[0, 1500], [800, 1900], [1600, 1600]] }
] }
```

## Change a copy

Read `info --full` before selecting handles. Put its `source_sha256` at the top level of the operations file alongside `ops`. Keep that digest with the selected handles. On mismatch stop and inspect the revised drawing before preparing another request. Omitting the digest accepts the current revision. Give a new file:

```sh
cad-axi query plan.dwg --layer CW
cad-axi edit plan.dwg --ops ops.json --out plan-edited.dwg
cad-axi diff plan.dwg plan-edited.dwg --each
```

with `ops.json`, naming the handle `query` printed:

```json
{ "ops": [
  { "op": "add_layer", "name": "MARK", "color": 1 },
  { "op": "add_text", "layer": "MARK", "at": [0, 25000], "height": 250, "value": "moved 100 mm" },
  { "op": "move", "h": "<handle from query>", "by": [0, 100] }
] }
```

An edit is refused with `would_lose` when the drawing holds anything the writer is not verified to keep; then use the overlay. Sheets exported from building models often hold objects the CAD library cannot read (sun settings, section and detail view styles, Advance Steel records). From a DWG, the engine keeps them as read, so a DWG copy of the drawing's own version carries them: edit an older drawing with `--as` and its version (the default is 2018). A copy to another version or to DXF is refused, naming them in `unknown_types`. Where the engine could not keep them, as from a DXF file, no copy keeps them: write the overlay as DWG, or as DXF with `--out <name>.dxf`. Hatches, splines, images, visual styles and xrecords are kept from a DWG to a DWG only, and visual styles only within one version or between 2013 and 2018. `move` shifts an entity and nothing else, and does not move a dimension. Every written drawing is a draft: open it in your CAD program and run AUDIT before relying on it.

## Change a layer's colour, linetype or state

```sh
cad-axi edit plan.dwg --ops layer.json --out plan-layer.dwg
cad-axi layers plan-layer.dwg --full
```

with `layer.json`, naming a layer `layers` printed:

```json
{ "ops": [
  { "op": "set_layer_props", "name": "SAN", "color": 1, "on": true }
] }
```

`set_layer_props` changes the layer itself: its colour (1 to 255), its linetype (one the drawing defines) or whether it is on. Give at least one of them. No entity changes; those drawn in the layer's colour show the new one. `set_layer` is different: it moves one entity to another layer. An unknown layer name is refused with `unknown_layer`.

## Another version or format

```sh
cad-axi convert plan.dwg --out plan-2013.dwg --as 2013
```

If a DWG returns `encrypted`, ask for a copy saved without password protection. This verdict uses the security flags in the R2004 and later DWG header.

## Room areas and vertices

Use `cad-axi query plan.dwg --handle <h> --full` to inspect the endpoints of a line or the ordered vertices of a polyline. Use `--save vertices.json` to export all matching rows. Coordinates are world XYZ in drawing units. A 2D polyline also reports its normal, closure flag and the signed bulge from each vertex to the next in its stored plane.

A sheet exported from a building model often draws no room outline: only the faces of the walls, the door sills, the floor edges and the room names. Measure the rooms the wall lines close with `cad-axi area plan.dwg --rooms --walls X-WALL --walls X-DOOR --tags X-ROOM-TAG --region -60000,-40000,0,20000 --save rooms.json`, where `X-WALL` holds the wall faces, `X-DOOR` the door sills and `X-ROOM-TAG` the room names.

The lines of every `--walls` layer are cut where they cross or touch, ends within 1 mm meet, and lines with a free end are dropped. The faces they close are the candidates; a face under 0.5 m², or under 0.3 m wide (twice its area over its perimeter), is not a room, so the band between a wall's two faces never is. Each room name on a `--tags` layer is joined from its pieces as in `texts --lines`, and lines stacked within two text heights in one face, such as a number over a name, are one name. A face that holds exactly one name is that room: one row with `area_m2`, `basis: walls`, `face`, and the face's `bbox` in drawing units. `face` is `clear` when the room lies inside walls drawn by both faces, and `drawn line` when it is measured to single lines. An island inside the face, such as a column drawn on a wall layer, is taken off. A name in no such face reads `area_m2: null` with `no closed face`; two names in one face both read `open to <the other>`. Add the layer of the door sills or floor edges with another `--walls` to close a room, or read it on the drawing. A door swing drawn on a `--walls` layer cuts its sector off the room. `--match <regex>` keeps only names that match, `--region` only walls and names in a box, and `--save` adds each face's wall handles. The rooms are never summed into a floor total: recesses, shafts and rooms open to each other are for the task to choose.

For room outlines, run `cad-axi area plan.dwg --layer ROOMS --save rooms.json`. Each row gives the world XY area in square metres for one closed polyline or circle. Curved polyline edges use their signed bulges. Each block placement contributes a separate row with its top-level insert handle. The default uses visible model-space layers. Use `--space` for a layout or `--all` to include off and frozen layers. Open boundaries are skipped. Use simple outlines for room takeoffs: crossing edges count algebraically, and holes or overlapping outlines are reported separately.
