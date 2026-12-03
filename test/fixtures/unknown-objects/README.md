# Objects the CAD library does not read

Made-up DWG sheets that hold objects of types ACadSharp does not read, at 2018, 2013, 2010, 2004 and 2000 (`unknown-<version>.dwg`). The tests (`test/write/write.test.ts`) and the write-matrix oracle edit them and check that every such object is kept.

Each is the made-up sheet of `../revit-sheet.ts`, written by the engine, with these added:

| Object | Type | Where |
| --- | --- | --- |
| Sun settings | `SUN` | One on the active viewport table entry and one on a paper-space viewport; from 2007 on only, as in AutoCAD |
| A section view style | `ACDBSECTIONVIEWSTYLE` | In `ACAD_SECTION_VIEW_STYLE` |
| A detail view style | `ACDBDETAILVIEWSTYLE` | In `ACAD_DETAIL_VIEW_STYLE`, with an xrecord in its extension dictionary |
| Advance Steel records | `ASTDWGID`, `ASTCOUNTER` (two), `ASTDBUNITS`, `ASTDBCLASSREGIST` | In `AST_RECORDS` |
| An Advance Steel record | `ASTCOUNTER` | In the extension dictionary of the first pipe line |

So a 2007-or-later sheet holds 10 such objects of 7 types, and an older one 8 of 6. The names and values are made up. The suns and view styles have the field layout LibreDWG reads; the Advance Steel records hold a few made-up numbers.

## Making them

`generator/` is a small .NET program on the engine's patched ACadSharp. It adds the classes, then encodes each object with ACadSharp's own DWG bit writer, reached by reflection because it is internal, so the file is one the library itself wrote. `make.ts` runs it at each version. It needs a built engine (`CONTRIBUTING.md`) and the .NET SDK:

```sh
node test/fixtures/unknown-objects/make.ts
```

The files are committed, so the tests need neither.
