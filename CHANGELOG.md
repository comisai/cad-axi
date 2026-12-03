# Changelog

## Unreleased

- `measure --by color` and `--by linetype` with `--layer` or `--group` now split each layer or group, as rows named `<name> · <value>`. Before, `--by` was dropped without saying so.
- When a `--full --save` command ends in `output_too_large`, the error now adds `saved: <file> (<n> rows)`: the file was written.
- `info --full` and `check --full` add `read_notes`, the reader's messages behind `read_warnings` and the `check` warning count, with `level`, `count` and `text`. Folders in a message are cut to the last name.
- `info`'s `editable_reason` and `would_lose` now give the same count of kinds. What only a DXF copy would drop is named apart: in `editable_reason`, and in the `would_lose` field `dxf_only`.
- A file named `.dwg` or `.dxf` that does not start like a drawing now exits 1 with `code: damaged`, advising to ask for the file again, instead of `not_cad` pointing at PDF tools.
- `edit` takes a new operation, `set_layer_props`, that changes a layer's colour (1 to 255), linetype or on state: `{ "op": "set_layer_props", "name": "<layer>", "color": 1, "linetype": "<defined>", "on": false }`. It needs at least one of the three. An unknown layer name exits 1 with `code: unknown_layer`. The verify step checks that the layer has the new values, that every other layer is unchanged and that no entity changed; the result adds `layers_changed`. Every layer's linetype is now part of the edit census.
- `convert` and `edit` to DXF no longer refuse a drawing for its three default materials (Global, ByLayer and ByBlock), which every drawing from AutoCAD 2007 on holds, so a DXF copy of a drawing `create` wrote now succeeds. Other materials still refuse a DXF copy with `would_lose`, now counted without the defaults. The copy's `warnings` say how many default objects the DXF left out; CAD programs make them again on open.

## 0.2.2

- `area` returns an `areas` row for each visible closed polyline or circle, with columns `h`, `layer`, `kind`, `insert` and `area_m2`. Each row measures world XY area in square metres, including curved edges and block transforms. Holes and overlapping outlines have separate rows. Use `--all` to include hidden outlines.
- `query --full` and saved query JSON include ordered XYZ `vertices` for lines and polylines. Polylines include `closed`, and 2D polylines also carry outgoing `bulges` and a `normal`. The polyline anchor in `at` uses the transformed first vertex.
- External-reference rows in `info` and `blocks --full` add `availability` alongside `file` and `folder`. A local reference can be `present` or `missing`. Paths outside the drawing directory, symlinks and locations that cannot be checked safely report `unchecked`.
- `check` prints the complete `checks` table on stdout and exits 1 when any verdict is `fail`. Callers can still read each row's `check` and `result` on that exit.
- DWG headers from R2004 onward that declare encrypted data or properties produce exit 1 with `code: encrypted`. A recognized but truncated DWG can produce exit 1 with `code: damaged`.
- A conflicting `--units` now exits 2 with `code: usage`. When the flag matches the declared unit, `units_basis` is `file`. For a drawing with no recognized unit, supplying the flag yields `given`.
