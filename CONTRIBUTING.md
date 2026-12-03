# Contributing to cad-axi

Thank you for helping. The plans in `docs/` say what cad-axi does and why; the design says how each command behaves.

## Building the engine

The engine is C# on ACadSharp, published with NativeAOT. You need the .NET SDK pinned in `engine/global.json`, and clang and zlib for NativeAOT. Without them locally, `scripts/engine-dev.Dockerfile` builds an image that has them. The engine is built against ACadSharp's source at a pinned commit with a small patch of cad-axi's (`engine/acadsharp/README.md`); fetch it first, with git on the path:

```sh
node scripts/fetch-acadsharp.mjs
cd engine
dotnet restore --locked-mode
dotnet publish -c Release -r linux-x64 --no-restore -o out/linux-x64     # or linux-arm64
node ../scripts/fetch-samples.mjs /tmp/samples
node ../scripts/engine-proof.mjs --engine out/linux-x64/cad-axi-engine --work /tmp/proof --report /tmp/proof.json --samples /tmp/samples
```

## Running the tests

The front end needs Node 22.18 or later. Unit tests run anywhere:

```sh
npm ci --ignore-scripts
npm run typecheck && npm run lint && npm test
```

Everything else runs the real engine, so it needs Linux on x64 or arm64 and an engine built into `engine/out/<platform>/` as above:

```sh
npm run test:contract   # every command, the AXI principles, hostile files
npm run test:write      # create, edit and convert at every version
npm run build && node scripts/assemble-package.mjs <engines> && npm run test:dist
```

On a Mac, build and test inside the image from `scripts/engine-dev.Dockerfile` with Node added.

## Before you start

- **Questions about the design:** open an [issue](https://github.com/comisai/cad-axi/issues) that names the section of the design or plan.
- **Security problems:** do not open a public issue. Follow [SECURITY.md](SECURITY.md).
- **Real drawings:** a drawing belongs to the people who made it and the people who paid for it. Never attach one to an issue or a pull request, and never add one to tests or fixtures. Show the problem with a made-up drawing instead.

## What a good change looks like

cad-axi is used by AI agents, so its output is part of its interface. These rules come from the design:
- **Output:** results go to stdout as TOON, starting with a summary line, within the size limits unless `--full` is given. Nothing goes to stderr.
- **Errors:** an error prints `message`, `code` and `usage` on stdout, with exit code 1, or 2 for a usage error. A message never echoes the path, flag or value it was given.
- **Honest numbers:** a number is measured, or it is absent. Never fill in a size, a unit or a length the file does not state.
- **Files are untrusted.** Bound everything a file can make large. Text from a file goes through the text-safety layer.
- **No network, no extra writes.** The tool reads the files it is given and writes only `--out`, `--save` and its own cache of what it read. It never replaces an existing drawing.
- **Writes are proved.** A change to writing comes with write-matrix tests that read the output back with an independent reader.
- **Dependencies:** the front end has one runtime dependency and the engine one library, both pinned exactly. Discuss any new dependency in an issue first. Nothing licensed under the GPL ships in the package.
- **Wording:** messages, help and docs use short, plain English sentences.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Keep each pull request to one topic.
3. Fill in the pull request template: what changed, why, and how you tested it.

`main` is protected. Every change goes through a pull request, and a maintainer squash-merges it.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
