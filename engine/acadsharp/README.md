# ACadSharp, patched

The engine is built on [ACadSharp](https://github.com/DomCR/ACadSharp) 3.8.67 from its source, with three patches of cad-axi's, applied in order, instead of the NuGet package.

| | |
| --- | --- |
| Library | ACadSharp 3.8.67, commit `53abe12d6cea66b2eacab89eaf5da79cc68ef148`, with the CSUtilities code it includes at `19ed548e34623a07cc440bb1dae080cd94e6b076` (`source.json`) |
| Licence | MIT, Copyright (c) 2021 Albert Domenech; CSUtilities MIT, Copyright (c) 2020 Albert Domenech. A patched copy may be used, changed and distributed under the same terms; `NOTICE` credits both |
| Patches | `unknown-objects.patch`, then `plot-styles.patch`, then `hatch-transform.patch` |
| Upstream | `unknown-objects.patch` is offered as [DomCR/ACadSharp#1452](https://github.com/DomCR/ACadSharp/pull/1452), the same change with a test of the library's own; the other two are not offered yet |

## Why

ACadSharp reads objects of a type it does not know (a sun, section and detail view styles, cell style maps, Advance Steel records and others) without their data, and its writer leaves them out. Drawings saved by AutoCAD and sheets exported from building models hold such objects, so the tool had to refuse to edit them. `unknown-objects.patch` makes three changes:

1. **Keep the bytes.** The DWG reader keeps each such object as the bytes it was read with, and the handles it refers to (`UnknownNonGraphicalObject.RawData`). The writer writes them back unchanged to a DWG file of the same version, as long as the object's owner is still there. A copy to another version or to DXF leaves them out, as before, and the tool refuses such a copy.
2. **Keep the class numbers.** An object's bytes start with its class number, so the classes read from a DWG file keep their numbers when the writer numbers the classes.
3. **Keep the objects no dictionary holds.** A sun is held by a viewport or a view, not by a dictionary, so the library never put it in the document. The patch adds it, and the writer writes the viewport's or view's handle to it.

A drawing that plots with named plot styles (`.stb`) gives each layer, and may give each entity, a plot style by name. ACadSharp read neither, and wrote 0 for the layer's, so `plot` could not apply the styles and a copy lost them. `plot-styles.patch` makes four changes:

1. **Read an entity's plot style.** The DWG reader reads the entity's plot style flags and, when the style is named, its handle (`Entity.PlotStyleHandle`).
2. **Read a layer's plot style in DXF.** The DXF reader read the plot style name dictionary (`ACDBDICTIONARYWDFLT`) without its entries, so a layer's plot style handle pointed at nothing. It now reads the entries as it does for any dictionary.
3. **Set a layer's plot style** from the handle it was read with.
4. **Write a layer's plot style.** The DWG and DXF writers write the layer's plot style handle, when it names a plot style placeholder in the document, in place of 0.

`hatch-transform.patch` fixes how a hatch's pattern moves. Moving a hatch added the pattern's whole angle to each pattern line again, multiplied its offsets and dashes by the pattern's scale again, and moved its offsets as if they were points, so a moved pattern hatch was written with another pattern. Each pattern line now moves as the hatch does: its base point as a point, its offset as a direction, its angle and dashes by the change in the pattern's angle and scale only. The engine now reads the pattern lines (for `plot`), and the check after each write compares them, which is how this showed.

## Building

`node scripts/fetch-acadsharp.mjs` fetches both repositories at the pinned commits into `src/` (not in the repository; git checks each commit by its hash) and applies the patches in the order `source.json` lists them. A second run with the same pins and patches does nothing. `ACadSharp.csproj` then builds the library for the engine alone. CI and the release workflow run the script before `dotnet restore`.

## Changing it

To change a patch, fetch the library, apply the patches before it, edit the source in `src/ACadSharp`, then write that patch again from there with `git -C engine/acadsharp/src/ACadSharp diff --binary`, leaving out what the earlier patches changed, and run the script. To move to another ACadSharp version, change `source.json` and check that the patches still apply. Once a released ACadSharp holds the changes, the engine goes back to the package and this folder goes away.
