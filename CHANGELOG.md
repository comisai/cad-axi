# Changelog

## Unreleased

- A declared drawing unit takes precedence. A conflicting `--units` exits with a usage error.
- `check` exits 1 if any check fails and prints every verdict.
- Reading a DWG that declares encrypted data or properties now reports `encrypted`.
- `info` and `blocks --full` report whether a local reference file is present, missing or unchecked.
- Full and saved queries include XYZ vertices for lines and polylines, plus the bulges and normal for 2D polylines.
- `area` measures closed polylines and circles in world XY, including curved edges and transformed block placements.
