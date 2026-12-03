// Makes the DWG fixtures in this folder (README.md). The engine writes the
// made-up sheet of revit-sheet.ts as DWG at each version, then the generator
// adds the objects ACadSharp does not read. Needs a built engine and the
// .NET SDK: node test/fixtures/unknown-objects/make.ts
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { enginePath } from '../../../src/bridge/engine.ts';
import { revitSheetDxf } from '../revit-sheet.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'unknown-objects-'));
try {
  writeFileSync(join(work, 'sheet.dxf'), revitSheetDxf());
  writeFileSync(join(work, 'none.json'), JSON.stringify({ ops: [] }));
  for (const [as, code] of [
    ['2018', 'AC1032'],
    ['2013', 'AC1027'],
    ['2010', 'AC1024'],
    ['2004', 'AC1018'],
    ['2000', 'AC1015'],
  ] as const) {
    const plain = join(work, `sheet-${as}.dwg`);
    execFileSync(enginePath(), [
      'edit',
      join(work, 'sheet.dxf'),
      '--ops',
      join(work, 'none.json'),
      '--out',
      plain,
      '--as',
      code,
    ]);
    execFileSync(
      'dotnet',
      [
        'run',
        '-c',
        'Release',
        '--project',
        join(here, 'generator'),
        '--',
        plain,
        join(here, `unknown-${as}.dwg`),
      ],
      { stdio: 'inherit' },
    );
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
