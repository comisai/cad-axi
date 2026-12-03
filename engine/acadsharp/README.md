# ACadSharp, patched

The engine is built on [ACadSharp](https://github.com/DomCR/ACadSharp) 3.8.67 from its source, with one patch of cad-axi's, instead of the NuGet package.

| | |
| --- | --- |
| Library | ACadSharp 3.8.67, commit `53abe12d6cea66b2eacab89eaf5da79cc68ef148`, with the CSUtilities code it includes at `19ed548e34623a07cc440bb1dae080cd94e6b076` (`source.json`) |
| Licence | MIT, Copyright (c) 2021 Albert Domenech; CSUtilities MIT, Copyright (c) 2020 Albert Domenech. A patched copy may be used, changed and distributed under the same terms; `NOTICE` credits both |
| Patch | `unknown-objects.patch` |
| Upstream | Offered as [DomCR/ACadSharp#1452](https://github.com/DomCR/ACadSharp/pull/1452), the same change with a test of the library's own |

## Why

ACadSharp reads objects of a type it does not know (a sun, section and detail view styles, cell style maps, Advance Steel records and others) without their data, and its writer leaves them out. Drawings saved by AutoCAD and sheets exported from building models hold such objects, so the tool had to refuse to edit them. The patch makes three changes:

1. **Keep the bytes.** The DWG reader keeps each such object as the bytes it was read with, and the handles it refers to (`UnknownNonGraphicalObject.RawData`). The writer writes them back unchanged to a DWG file of the same version, as long as the object's owner is still there. A copy to another version or to DXF leaves them out, as before, and the tool refuses such a copy.
2. **Keep the class numbers.** An object's bytes start with its class number, so the classes read from a DWG file keep their numbers when the writer numbers the classes.
3. **Keep the objects no dictionary holds.** A sun is held by a viewport or a view, not by a dictionary, so the library never put it in the document. The patch adds it, and the writer writes the viewport's or view's handle to it.

## Building

`node scripts/fetch-acadsharp.mjs` fetches both repositories at the pinned commits into `src/` (not in the repository; git checks each commit by its hash) and applies the patch. A second run with the same pins and patch does nothing. `ACadSharp.csproj` then builds the library for the engine alone. CI and the release workflow run the script before `dotnet restore`.

## Changing it

To change the patch, edit the source in `src/ACadSharp`, then write the patch again from there, with `git -C engine/acadsharp/src/ACadSharp diff --binary > engine/acadsharp/unknown-objects.patch`, and run the script. To move to another ACadSharp version, change `source.json` and check that the patch still applies. Once a released ACadSharp holds the change, the engine goes back to the package and this folder goes away.
