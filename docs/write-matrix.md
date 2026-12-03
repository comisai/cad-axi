# Write matrix

What the writer is shown to carry, and how that is checked. It decides the verified lists in `src/write/preflight.ts`: an edit or a conversion goes ahead only when every entity kind, class and object type in the drawing is on them.

## How it is checked

Every write is read again by a fresh engine process and compared before it is reported (`src/write/verify.ts`):
- `create`: every entity the specification asks for is found once, with its kind, layer, geometry and text, and nothing else is there;
- `edit` and `convert`: every entity the operations do not name is unchanged in kind, layer, geometry, style, text bytes and extended data; every entity they name reads back as the source one with exactly those operations done; no layer, block, class or object type is lost; every visual style, xrecord, image definition and reactor, raster variables object and draw-order table reads back with the same content, and every object of a type the CAD library does not read reads back with the same bytes and finds every handle it refers to (below).

CI adds independent readers (`scripts/oracles/write-matrix.mjs`): the built tool writes the sample, a made-up sheet of hatches and splines, and a made-up file of dimensions at every version it offers, as DWG and DXF, through `create` and `convert`, and LibreDWG 0.14 reads every DWG and ezdxf 1.4.5 every DXF. Each must find every entity kind with the same counts. It also edits the sheet, moving every hatch and spline, and edits a made-up sheet exported from a building model (`test/fixtures/revit-sheet.ts`): LibreDWG must read every entity, visual style, xrecord, image object and draw-order table. And it edits made-up sheets holding objects ACadSharp does not read (`test/fixtures/unknown-objects`) at each version: LibreDWG must find every entity and every object of the sheet in the copy, as many times.

For hatches, splines, dimensions and images, and for the objects below, CI also uses AutoCAD's own files (`scripts/oracles/sample-writes.mjs`): the engine re-saves each of ACadSharp's sample drawings as 2018, as 2004 and at its own version where the engine writes it, then moves every hatch, spline and image, and every record of those kinds, and every such object, must read back as the check after an edit expects. Objects kept as read, and what hangs on them, are counted at the sample's own version only, the one copy that carries them. Objects that hang on something the writer is known to lose (a table) are left out of that count.

## What was measured

On 2026-11-22, each of ACadSharp's eight sample drawings (written by AutoCAD from R14 to 2018, 341 entities each) was converted to 2018 and to 2004 with no refusal, read again and compared entity by entity:

| Result | Kinds |
| --- | --- |
| Came through unchanged, and the engine reads all of their content | LINE, ARC, CIRCLE, ELLIPSE, LWPOLYLINE, POINT, TEXT, ATTDEF, INSERT with attributes, SOLID, 3DFACE, VIEWPORT |
| Came through, but the engine does not read their content, so survival is not proved | 3DSOLID, MESH, REGION, MULTILEADER, MLINE, LEADER, TOLERANCE, IMAGE, PDFUNDERLAY, WIPEOUT, RAY, XLINE, POLYLINE |
| Changed | MTEXT (4 of 576 changed text), SPLINE (2 of 32 changed in the 2004 copy: fit points) |
| Lost | ACAD_TABLE (half), SHAPE (all) |

### Hatches, splines and dimensions

On 2026-12-03 the engine read their full content, and the seven DWG samples and the R2000 DXF sample were re-saved and compared again.

| Kind | DWG to DWG | Through DXF | Carried |
| --- | --- | --- | --- |
| HATCH | Unchanged at 2018 and 2004, and after a move | The DXF reader drops the hatch style and adds a seed point | DWG only |
| SPLINE | Unchanged at 2018, and after a move. Before 2013 a file keeps fit points or control points, not both | The DXF reader drops the knot parametrization and flags | DWG only; before 2013 not for splines whose fit points would be lost |
| DIMENSION (all seven types) | Unchanged | Unchanged, to DXF and from DXF | DWG and DXF |

- A dimension's picture is a stored block. A re-save keeps it; `move` is refused for a dimension because the picture is not redrawn.
- `create` writes hatches with straight edges and splines. It does not write dimensions: ACadSharp 3.8.35 draws a new dimension's picture wrongly.
- ACadSharp 3.8.35's own translation also shifts directions and lengths (spline tangents, hatch pattern lines and curved edges, viewport size), leaves a text's alignment point and ignores a flipped normal. The engine moves each kind itself.

### Visual styles, xrecords, images and draw order

On 2026-12-03 the engine moved to ACadSharp 3.8.67, whose DWG writer writes visual styles (3.8.35 left every one out). The engine reads the content of these objects, found from the root dictionary and from the extension dictionary of every table entry, entity and object: a digest of every property, with references to other objects as handles. A draw-order table lists its pairs. The verify step compares them by handle; an image's definition reactor is made again with a new handle on every write, and is matched by the image that owns it.

The seven DWG samples were re-saved to their own version, 2018 and 2004, and a real 2018 sheet exported from a building model to its own version:

| Object | DWG to DWG | Through DXF | Carried |
| --- | --- | --- | --- |
| VISUALSTYLE | Unchanged within one version, and between 2013 and 2018. Changed from 2010 or earlier to 2018, and from 2013 or 2018 to 2004 | Left out by the DXF writer | DWG only, within one version or between 2013 and 2018 |
| XRECORD | Unchanged, except those that hang on what is lost: on section and detail view styles in a copy to another version (below), or holding a handle to a table's content | Most left out | DWG only |
| IMAGE, IMAGEDEF, IMAGEDEF_REACTOR, RASTERVARIABLES | Unchanged, and after a move; the reactor gets a new handle | Definition and variables change | DWG only |
| SORTENTSTABLE | Unchanged; deleting an entity takes its pair | Unchanged in three files | DWG only, until more evidence |

In CI, 0 of 34 re-saves and moves of the samples change one: 5,136 xrecords, 288 visual styles, 34 images with their definitions, reactors and raster variables, and 102 draw-order tables. LibreDWG 0.14 reads every such object back from the engine's copies.

### Objects the CAD library does not read

Drawings saved by AutoCAD and sheets exported from building models hold objects of types ACadSharp does not read: sun settings (SUN), section and detail view styles, Advance Steel records (AST*), cell style maps and others. The library reads them without their data, and its writer left them out. The engine is built on ACadSharp with a small patch (`engine/acadsharp/README.md`) that keeps each such object of a DWG file as the bytes it was read with, and writes them back unchanged to a DWG of the same version. Class numbers stay as they were read, because an object's bytes start with its class number. A sun, which no dictionary holds, is kept with the viewport or view that holds it. The objects an edit does not touch are the only ones kept this way: deleting an entity takes the objects that hang on it.

The engine lists each such object with a digest of its bytes and a count of the handles it refers to that the copy does not hold; the check after a write compares both, by handle. So `edit` and `convert` carry them into a DWG of the drawing's own version (`--as` with its version; the default is 2018). A copy to another version, or to DXF, cannot carry them and is refused with `would_lose`, which names them in plain words and says which copy keeps them.

| Evidence | Result |
| --- | --- |
| Made-up sheets with two suns (from 2007 on), a section and a detail view style (the detail one with an xrecord), and Advance Steel records of four kinds, one on a pipe line, each written by ACadSharp's own bit writer, at 2018, 2013, 2010, 2004 and 2000 (`test/fixtures/unknown-objects`) | An edit at each version keeps every object byte for byte, with the xrecord; deleting the pipe line takes its record. LibreDWG 0.14 finds the same entities and objects in each copy as in the sheet |
| AutoCAD's sample drawings at their own version | 76 such objects, and the xrecords on them, read back unchanged |
| A real 2018 drawing exported from a building model, refused before for such objects | Editable; an edit that moves a label, adds a layer and a text and recolours a layer is accepted, and its copy holds every such object byte for byte, as does a copy of the copy. LibreDWG reads the copy |

### Lost

Classes and object types lost from AutoCAD's files: the table content and geometry classes, the evaluation graph and the solid history classes. In a copy to another version or to DXF, also CELLSTYLEMAP, the section and detail view styles, the associative persistent sub-entity managers and every other object kept as read (above).

Writing DXF drops materials: a DXF copy of a drawing with MATERIAL objects reads back with none. It also leaves out empty dictionaries. Every drawing from AutoCAD 2007 on holds three default materials (Global, ByLayer and ByBlock), and a CAD program makes them again when it opens a file without them. So a DXF copy is refused only for other materials. AutoCAD hangs six texture-tile xrecords on each default material; they do not make it a material of the drawing's own, though xrecords are still unverified and refuse the file on their own. The engine marks the default materials and AutoCAD's standard root dictionaries in its object census (`defaults`), and the verify step checks that every other object of each type reads back from the DXF. The copy's warnings say how many defaults it left out.

Before AC1018, a file does not record how many objects each class has; for those outputs a class need only be present, and the object census counts.

## The verified lists

- **Entity kinds:** LINE, ARC, CIRCLE, ELLIPSE, LWPOLYLINE, POINT, TEXT, MTEXT, ATTDEF, INSERT, SOLID, 3DFACE, VIEWPORT, DIMENSION. MTEXT is on the list although four texts changed: the verify step compares every MTEXT's text bytes, so a change is caught and the write refused.
- **Entity kinds, DWG only:** HATCH, SPLINE and IMAGE.
- **Classes and object types:** those the writer puts in every new drawing: dictionaries, layouts, scales, multiline, multileader and table styles, dictionary variables, materials (in DXF, only the three defaults) and the default-dictionary and placeholder objects; and, between DWG files only, VISUALSTYLE (within one version, or between 2013 and 2018), XRECORD, IMAGEDEF, IMAGEDEF_REACTOR, RASTERVARIABLES and SORTENTSTABLE.
- **Objects the CAD library does not read:** any type, in a DWG copy of the drawing's own version, when the engine kept every object of the type as read.

So a drawing that `cad-axi create` wrote can be edited, and so can a DWG whose only other contents are visual styles, xrecords, images, draw order and objects kept as read. Where the engine could not keep such an object as read (from a DXF file, for one), the drawing is refused with `would_lose`, which names those types in plain words first (`unknown_types`) and says no copy keeps them, and the overlay (`create --like`, as DWG or DXF) carries the changes. A kind joins the list only with a test that reads its full content and shows it survive.

A class is counted by the objects the drawing holds (`live`), not by the count its file states: AutoCAD's count can include objects since erased, which no copy writes again.

## Still to do

- **Objects kept as read in AutoCAD.** A copy that carries objects the library does not read has not been opened in AutoCAD with AUDIT yet (A5, L8). The patch is offered to ACadSharp; once a release has it, the engine goes back to the released package (`engine/acadsharp/README.md`).
- A person opens sample outputs of each release that writes in AutoCAD or DWG TrueView and runs AUDIT (master plan A5).
- The owner opens edited copies of their own drawings without a recovery prompt (L8).
