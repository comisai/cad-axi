# Write matrix

What the writer is shown to carry, and how that is checked. It decides the verified lists in `src/write/preflight.ts`: an edit or a conversion goes ahead only when every entity kind, class and object type in the drawing is on them.

## How it is checked

Every write is read again by a fresh engine process and compared before it is reported (`src/write/verify.ts`):
- `create`: every entity the specification asks for is found once, with its kind, layer, geometry and text, and nothing else is there;
- `edit` and `convert`: every entity the operations do not name is unchanged in kind, layer, geometry, style, text bytes and extended data; every entity they name reads back as the source one with exactly those operations done; no layer, block, class or object type is lost.

CI adds independent readers (`scripts/oracles/write-matrix.mjs`): the built tool writes the sample, a made-up sheet of hatches and splines, and a made-up file of dimensions at every version it offers, as DWG and DXF, through `create` and `convert`, and LibreDWG 0.14 reads every DWG and ezdxf 1.4.5 every DXF. Each must find every entity kind with the same counts. It also edits the sheet, moving every hatch and spline.

For hatches, splines and dimensions CI also uses AutoCAD's own files (`scripts/oracles/sample-writes.mjs`): the engine re-saves each of ACadSharp's sample drawings as 2018 and 2004, then moves every hatch and spline, and every record of those three kinds must read back as the check after an edit expects.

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

Classes and object types lost from AutoCAD's files: VISUALSTYLE, XRECORD, CELLSTYLEMAP, the section and detail view styles, the table content and geometry classes, the evaluation graph, the solid history classes and the associative persistent sub-entity managers.

Writing DXF drops materials: a DXF copy of a drawing with MATERIAL objects reads back with none. It also leaves out empty dictionaries. Every drawing from AutoCAD 2007 on holds three default materials (Global, ByLayer and ByBlock), and a CAD program makes them again when it opens a file without them. So a DXF copy is refused only for other materials. AutoCAD hangs six texture-tile xrecords on each default material; they do not make it a material of the drawing's own, though xrecords are still unverified and refuse the file on their own. The engine marks the default materials and AutoCAD's standard root dictionaries in its object census (`defaults`), and the verify step checks that every other object of each type reads back from the DXF. The copy's warnings say how many defaults it left out.

Before AC1018, a file does not record how many objects each class has; for those outputs a class need only be present, and the object census counts.

## The verified lists

- **Entity kinds:** LINE, ARC, CIRCLE, ELLIPSE, LWPOLYLINE, POINT, TEXT, MTEXT, ATTDEF, INSERT, SOLID, 3DFACE, VIEWPORT, DIMENSION; and, between DWG files only, HATCH and SPLINE. MTEXT is on the list although four texts changed: the verify step compares every MTEXT's text bytes, so a change is caught and the write refused.
- **Classes and object types:** those the writer puts in every new drawing: dictionaries, layouts, scales, multiline, multileader and table styles, dictionary variables, materials (in DXF, only the three defaults) and the default-dictionary and placeholder objects.

So a drawing that `cad-axi create` wrote can be edited. Most drawings from AutoCAD hold visual styles and xrecords, and are refused with `would_lose`; for those the overlay (`create --like`) carries the changes. A kind joins the list only with a test that reads its full content and shows it survive.

## Still to do

- **VISUALSTYLE, XRECORD and IMAGE.** Drawings saved by AutoCAD, and sheets exported from building models, hold them, so such drawings are still refused. ACadSharp's writer leaves every visual style out, so that one needs a change in the library. Some xrecords were lost from the samples, and the engine reads neither xrecord entries nor image definitions. SUN, SORTENTSTABLE, the view styles and others are in the same files and are not verified.
- A person opens sample outputs of each release that writes in AutoCAD or DWG TrueView and runs AUDIT (master plan A5).
- The owner opens edited copies of their own drawings without a recovery prompt (L8).
