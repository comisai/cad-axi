# Changelog

## Unreleased

- A declared drawing unit takes precedence. A conflicting `--units` exits with a usage error.
- `check` exits 1 if any check fails and prints every verdict.
- Reading a DWG that declares encrypted data or properties now reports `encrypted`.
