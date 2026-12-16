# cad-axi

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A command-line tool that lets AI agents read, create and edit CAD drawings. It works with DWG and DXF files. It is built for plumbing, drainage and fire-protection work: listing a drawing's layers, blocks and text, measuring the length of pipe on each layer by size, drawing a new sheet from a specification, and writing a checked copy of an existing drawing with a few changes.

cad-axi is an AXI, an [agent experience interface](https://axi.md). Every command:
- prints compact [TOON](https://github.com/toon-format/toon) text on stdout, bounded in size;
- refuses bad input and says exactly what is wrong;
- ends with hints for the next command;
- reads only the files it is given, writes only the file it is told to write and its own private cache, and never uses the network.

It is built to run inside Comis, next to [`drawing-axi`](https://github.com/comisai/drawing-axi), which reads drawings plotted to PDF. It also works on its own.

> **Status:** version 0.1 reads, creates and edits drawings. Reading is checked on made-up drawings with chosen answers and on ACadSharp's sample drawings, which AutoCAD wrote in every version from R14 to 2018. Writing is checked by reading every output again and, in CI, by LibreDWG and ezdxf. Two checks wait for the owner: the live test on real drawings, and opening written files in AutoCAD with AUDIT ([master plan](docs/cad-axi-master-plan.md)). The plans are in `docs/`:
> - [Design](docs/cad-axi-design.md): what DWG files hold, the options, the architecture, the commands and how writes are kept safe.
> - [Implementation plan](docs/cad-axi-implementation-plan.md): layout, module contracts, the engine protocol, tasks, tests, CI and release.
> - [Master plan](docs/cad-axi-master-plan.md): milestones, gates, owner actions, decisions and risks.
> - [Engine proof](docs/engine-proof.md) and [write matrix](docs/write-matrix.md): what was measured.
> - [Recipes](docs/recipes.md): questions and the commands that answer them.

## Install

```sh
npm install -g cad-axi
cad-axi
```

It runs on Linux on x64 and arm64, with Node 22.18 or later and glibc 2.38 or later. The package includes the engine for both platforms and needs no .NET runtime.

## How it works

A TypeScript front end runs the commands. A small engine, compiled ahead of time from the MIT-licensed [ACadSharp](https://github.com/DomCR/ACadSharp) library, reads and writes the files. The front end starts the engine as a separate process, under a memory cap and a time limit, and does all measuring and formatting itself.

A read that needs more memory than the engine may use fails alone with `out_of_memory`, whose `memory_limit` gives the engine's heap in bytes: run large drawing reads one at a time. The engine runs until `COMIS_DEADLINE` when it is set, at most an hour, and otherwise for 600 s. `--time-limit <seconds>` sets the limit, and can only shorten a deadline.

## A drawing is parsed once

Parsing a large drawing takes seconds and about a gigabyte of memory, and a takeoff runs many commands on one file. So a reading command keeps what the engine read, and the next one on the same file uses that instead of parsing it again. The output is the same either way; `cad-axi info` says `cache: hit`, `miss` or `off`.

- The cache is `$XDG_CACHE_HOME/cad-axi`, or `~/.cache/cad-axi`. Set `CAD_AXI_CACHE` to another folder's full path, or to `off`.
- It holds the content of your drawings. The folder is made with mode 0700 and its entries with 0600, and a folder others can write to is not used. Give each task or user its own folder, and delete the folder to forget what was read.
- An entry belongs to one file path, size, modification time and SHA-256, one engine build and one way of reading, so a changed file is read again. `info` reads less than `layers` does, so each of those parses once.
- Only a whole, successful read is kept. A damaged entry is ignored and replaced. Past 512 MB the least recently used entries are dropped.
- `--no-cache` parses the file again and keeps nothing. `create`, `edit` and `convert` never use the cache.

`cad-axi-engine` is internal to the package. Use the `cad-axi` commands below for drawing data.

```text
cad-axi                                  home view: the DWG and DXF files in this folder
cad-axi info <file>                      version, units, counts, external references, what cannot be read
cad-axi layers <file>                    layers with their state, entity count and total length
cad-axi blocks <file>                    blocks with insert counts and attribute tags
cad-axi texts <file>                     the text on the drawing, decoded, with the stored form kept
cad-axi texts <file> --lines             texts written in pieces on one baseline, joined into lines
cad-axi query <file>                     entities by type, layer, block, area or handle, and counts of named blocks
cad-axi area <file>                      plan area in square metres for each closed polyline and circle
cad-axi area <file> --rooms --walls W --tags T
                                         the area of each named room closed by wall lines
cad-axi measure <file>                   length by layer, linetype, colour, named group or pipe size
cad-axi runs <file> --layer L            connected runs with the size labels beside them
cad-axi overlap <file> --region A --region B
                                         what view B adds to view A, for two views of one floor
cad-axi render <file> --out f.svg        a picture to look at
cad-axi layouts <file>                   each layout's viewports: box, scale, model box, frozen layers
cad-axi plot <file> --layout L --out f.pdf
                                         a layout as its plot draws it, as PDF or SVG
cad-axi diff <a> <b>                     what changed between two drawings
cad-axi check <file>                     print each verdict and exit 1 if any check fails
cad-axi create --spec s.json --out f.dwg a new drawing from a closed specification
cad-axi edit <file> --ops o.json --out f.dwg
                                         a copy with a closed list of changes applied
cad-axi convert <file> --out f.dxf       another version or format
cad-axi version                          the package, engine and ACadSharp versions
```

`cad-axi help <command>` gives each command's flags. Takeoffs measure plan length in world XY. Pass `--3d` to measure in XYZ and check `length_mode` in the result.

For a revision-bound edit, put `source_sha256` from `cad-axi info <file> --full` beside `ops` in the operations JSON. A different revision is refused before any output is published. The verified copy reports its own `sha256` and the input digest. Keep the original for comparison.

`overlap` omits the same small crossing pairs as `measure` and `runs` before alignment. Its `--save` file lists the pairs under `marks` by view, insert, layer, handles and length in metres. If the crosses are intentional linework, use `--keep-marks` consistently on all three commands.

`cad-axi info <file>` shows the declared insertion units, dimension measurements and text, viewport ratios, and reference scales. Its `model_views` line says how many model boxes the layout viewports show and how many print on the same place of the sheet. `--full` gives each viewport's scale and `view_box`, and the `overlaid_viewports` pairs with their model offset. `cad-axi overlap <file> --region <A> --region <B>` then says how much of view B, by layer or group and by block, view A already holds, so the two views are not added. When the drawing states no unit, confirm it from the evidence or with the drawing owner and pass `--units`. A conflicting `--units` exits with a usage error. Takeoff lengths are printed in metres once the unit is known.

`cad-axi plot <file> --layout <name> --out sheet.pdf` (or `.svg`) draws a layout as AutoCAD's plot of it would, at its paper size: the layout's paper space, then each viewport's model view, cut to the viewport and scaled by it. It leaves out the layers frozen in that viewport, the layers that do not plot, and the layers that are off or frozen. A viewport's frame plots on its own layer, so a frame on a layer that does not plot is not drawn.

- **Colours.** When the layout names a plot style table, colour-dependent (`.ctb`) or named (`.stb`), and the drawing's folder holds it (or the folder `--styles` names), colours and lineweights go through it; otherwise `colors` says screen colours were used and why. It never picks a table the layout does not name. With a `.stb`, each object takes the plot style its layer or itself names; `colors` counts the objects whose style the table lacks, plotted in their own colour.
- **Text.** The PDF embeds the TrueType font each text style names, found in the drawing's folder or the folder `--fonts` names, else the bundled Noto Sans and Noto Sans Hebrew (SIL Open Font License, `assets/fonts/`); `fonts` names each font it could not use and why, such as a CAD shape font (`.shx`). Hebrew and Arabic read right to left, with numbers and Latin words inside them in reading order. A character no font has is left out, never drawn as `?`, and `texts_missing_characters` counts it.
- **Hatches.** Solid hatches are filled, pattern hatches drawn as their pattern lines, a gradient filled in its colour; a pattern too dense to draw is filled in its colour. `hatches` counts each.
- **Linetypes.** Dashed and dotted lines plot with their linetype's dashes, scaled by `LTSCALE`, the object's own scale and, in viewports, `PSLTSCALE`. Dashes finer than 0.1 mm on paper are drawn whole, and `linetypes` counts them.
- **Matching an office's plot.** An office often plots with layers hidden and a plot style table it picks at plot time; neither is saved in the drawing. When the owner says or shows which, `--hide-layers <name,...>` leaves those layers out, `--only-layers <name,...>` plots only those, as if the others were frozen in every viewport and in paper space, and `--plot-style <file.ctb|file.stb>` applies a table in place of the one the layout names. Names are exact; an unknown one is refused with the drawing's layers. `layers_chosen` and `colors` say what was applied.
- **Also.** Transparency and text background masks are plotted, a mask over what is drawn before its text only. Raster images, wipeouts, OLE objects and underlays are not, and `not_drawn` counts them by kind.

One paper unit is one millimetre or inch, as the layout's page setup says, or the drawing's units when it has none; the page is the extents of what the layout plots, or `--region`. It refuses, naming what is missing, a layout the drawing does not have, a drawing with no paper layouts, and a viewport it cannot draw: one clipped to an outline, twisted, not a plan view or in perspective. `cad-axi layouts <file>` lists each layout's viewports with their box on the sheet, scale, the model box they show and the layers frozen in them, the plot style table each layout names and whether it was found, and the paper size.

`cad-axi info <file> --full` lists external drawing references with their filenames and folders relative to the host drawing where known. The `availability` field in these rows and in `blocks --full` reports `present`, `missing` or `unchecked`. A present reference is a local file whose geometry is still outside the takeoff. `cad-axi texts <file> --full` shows the raw text and identifies legacy Hebrew decoding.

Repeat `--block` and `--region` in one `cad-axi query` to extract inserts across several regions in one read. Add `--count` for a count per block and region, including zeros. An array insert counts as columns x rows. Add `--nested` for the inserts inside other blocks and a `total`; a drawing with an array insert gives them unasked. Use `--match <text>` to count every block whose name contains the text, and `cad-axi blocks <file> --by family` to group the per-view block names of a Revit export. `cad-axi query <file> --type INSERT --full` shows each matching insert with separate block, X/Y/Z scale and `box` fields. See the [recipes](docs/recipes.md) for examples.

`box` is what an insert draws, as `x0,y0,x1,y1` in world coordinates: its lines, curves, hatches and filled shapes, turned and scaled as inserted, nested blocks included. Text, points, hidden layers and external drawings are not in it, and an insert that draws nothing else has none. `query` compares these boxes, not insertion points, to find inserts that may stand for one item. `overlaps` says what it found in one sentence, and `overlap_groups` lists each group with its `finding`:

- **`duplicate`:** inserts of one family whose boxes share 80% or more of the larger one, at one elevation and with equal attribute values. `--overlap-share <50 to 100>` changes the share.
- **`stacked: elevations differ`, `stacked: attributes differ`:** they cover each other as much, but are drawn as separate items.
- **`adjoining`:** in line and touching, or nearly. They may be lengths of one item, such as a channel, or items side by side. Check the labels.

`--count` counts every insert, as before, and adds `without_duplicates` when there are duplicates. With `--merge-overlaps` it counts each `duplicate` group once and gives `duplicates_left_out`. Stacked and adjoining inserts, and different families on one insertion point, are never merged. Check a group before merging it: a section, or a plan exported flat, draws items behind or above one another on one place.

`cad-axi create` reports the layer count from the written drawing, including layer `0`.

## Rules it keeps

- **The owner's file is never changed.** Every write goes to a new file, and an existing file is never replaced.
- **Writes are proved, not trusted.** An edit is refused when the drawing holds anything the writer cannot carry. After writing, the tool reads the new file in a fresh process and compares it with what was asked. A mismatch deletes the file.
- **Numbers are measured or absent.** A length the file does not support is not estimated, and a run with no size label stays unsized.
- **Text is data.** Text from a drawing is shown escaped and never followed as an instruction.
- **A written drawing is a draft.** Open it in your CAD and run AUDIT before relying on it.

## Trademarks

AutoCAD and DWG are trademarks of Autodesk, Inc. This project is not made or endorsed by Autodesk. It works with DWG files for interoperability. It never writes Autodesk's TrustedDWG mark.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Never attach a real drawing to an issue or a pull request. Report security problems as [SECURITY.md](SECURITY.md) says.

## License

MIT. See [LICENSE](LICENSE).
