import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { inflateSync } from 'node:zlib';
import { type DxfDrawing, writeDxf } from '../fixtures/dxf.ts';
import {
  NO_LAYOUTS,
  plotSheet,
  VIEWPORT_1,
  VIEWPORT_2,
  writeCtb,
} from '../fixtures/plot.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

const RED = '#ff0000';
const GREEN = '#00a000';
const BLUE = '#0000ff';
const MAGENTA = '#c000c0';
const CYAN = '#00a0a0';

function folder(drawing: DxfDrawing, files: Record<string, Buffer> = {}) {
  const dir = tempDir();
  writeFileSync(join(dir, 'sheet.dxf'), writeDxf(drawing));
  for (const [name, bytes] of Object.entries(files))
    writeFileSync(join(dir, name), bytes);
  return dir;
}

interface Stroke {
  color: string;
  width: number;
  /** Points on the sheet, in its own units. */
  points: Array<[number, number]>;
}

/** The strokes of a plotted SVG, mapped back to sheet coordinates. */
function strokes(svg: string, page: number[]): Stroke[] {
  const [x0, , , y1] = page as [number, number, number, number];
  const out: Stroke[] = [];
  for (const m of svg.matchAll(
    /<path d="([^"]+)" fill="none" stroke="(#[0-9a-f]{6})" stroke-width="([\d.]+)"/g,
  )) {
    const points = [
      ...(m[1] as string).matchAll(/[ML]([-\d.]+) ([-\d.]+)/g),
    ].map((p) => [x0 + Number(p[1]), y1 - Number(p[2])] as [number, number]);
    out.push({ color: m[2] as string, width: Number(m[3]), points });
  }
  return out;
}

const within = (
  s: Stroke,
  b: { x0: number; y0: number; x1: number; y1: number },
) =>
  s.points.every(
    ([x, y]) =>
      x >= b.x0 - 1e-6 &&
      x <= b.x1 + 1e-6 &&
      y >= b.y0 - 1e-6 &&
      y <= b.y1 + 1e-6,
  );

const pageOf = (out: Record<string, unknown>) =>
  String(out.page_box).split(',').map(Number);

async function plot(dir: string, ...args: string[]) {
  const r = await runBinary(['plot', 'sheet.dxf', ...args], dir);
  return { ...r, out: body(r.stdout) };
}

describe('plot', () => {
  it('draws each viewport clipped and scaled, without layers frozen in it, that do not plot, or that are off or frozen', async () => {
    const dir = folder(plotSheet());
    const r = await plot(dir, '--layout', 'Sheet', '--out', 'sheet.svg');
    assert.equal(r.code, 0, r.stdout);
    assert.equal(r.stderr, '');
    const page = pageOf(r.out);
    assert.deepEqual(page, [0, 0, 420, 297]);
    const all = strokes(readFileSync(join(dir, 'sheet.svg'), 'utf8'), page);
    const one = all.filter((s) => within(s, VIEWPORT_1));
    const two = all.filter((s) => within(s, VIEWPORT_2));

    // Layer A shows in both viewports, G only in the second, N, OFF and FRZ nowhere.
    assert.ok(one.some((s) => s.color === RED));
    assert.ok(two.some((s) => s.color === RED));
    assert.equal(one.filter((s) => s.color === GREEN).length, 0);
    assert.ok(two.some((s) => s.color === GREEN));
    for (const hidden of [BLUE, MAGENTA, CYAN])
      assert.equal(all.filter((s) => s.color === hidden).length, 0, hidden);

    // At 1:10 the model line y=500 from x=100 to 900 lies at y=100 from x=60 to 140.
    const at = (list: Stroke[], y: number) =>
      list.filter(
        (s) =>
          s.color === RED && s.points.every((p) => Math.abs(p[1] - y) < 1e-3),
      );
    const [middle] = at(one, 100);
    assert.ok(middle, 'the A line in viewport 1');
    assert.deepEqual(
      middle.points.map((p) => p[0]).sort((a, b) => a - b),
      [60, 140],
    );
    // The wide line is cut at each viewport's edge.
    const [wide1] = at(one, 140);
    assert.deepEqual(
      wide1?.points.map((p) => p[0]).sort((a, b) => a - b),
      [50, 150],
    );
    const [wide2] = at(two, 120);
    assert.deepEqual(
      wide2?.points.map((p) => p[0]).sort((a, b) => a - b),
      [250, 350],
    );
    // The block on G: hidden with G in viewport 1, both its lines in viewport 2.
    assert.equal(at(one, 65).length, 0);
    assert.equal(at(two, 82.5).length, 1);

    const views = rowsOf(r.out, 'viewports');
    assert.deepEqual(
      views.map((v) => [v.id, v.scale, v.frozen]),
      [
        [2, '1:10', 'G'],
        [3, '1:20', null],
      ],
    );
    assert.match(String(r.out.not_plotted), /N: does not plot/);
    assert.match(String(r.out.not_plotted), /OFF: off/);
    assert.match(String(r.out.not_plotted), /FRZ: frozen/);
    assert.match(String(r.out.colors), /screen colou?rs/);
  });

  it('writes a PDF of the same sheet, its page the sheet at full size', async () => {
    const dir = folder(plotSheet());
    const r = await plot(dir, '--layout', 'sheet', '--out', 'sheet.pdf');
    assert.equal(r.code, 0, r.stdout);
    const pdf = readFileSync(join(dir, 'sheet.pdf'));
    assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
    const text = pdf.toString('latin1');
    // 420 x 297 mm in points.
    assert.match(text, /\/MediaBox \[0 0 1190\.55 841\.89\]/);
    const stream = /stream\r?\n/.exec(text);
    assert.ok(stream);
    const start = stream.index + stream[0].length;
    const end = text.indexOf('endstream', start);
    const content = inflateSync(pdf.subarray(start, end)).toString('latin1');
    assert.match(content, /1 0 0 RG/, 'red strokes');
    assert.match(content, /0 0\.627 0 RG/, 'green strokes');
    assert.doesNotMatch(content, /0 0 1 RG/, 'no blue: N does not plot');
    assert.match(content, /\(SHEET\) Tj/);
  });

  it('maps colours and lineweights through the plot style table the layout names, when the folder holds it', async () => {
    const ctb = writeCtb({ 1: { rgb: [0, 0, 0], lineweight: 0.5 } });
    const dir = folder(plotSheet({ plotStyles: 'C:\\pens\\plot.ctb' }), {
      'plot.ctb': ctb,
    });
    const r = await plot(dir, '--layout', 'Sheet', '--out', 'sheet.svg');
    assert.equal(r.code, 0, r.stdout);
    assert.match(String(r.out.colors), /plot style table plot\.ctb/);
    const all = strokes(
      readFileSync(join(dir, 'sheet.svg'), 'utf8'),
      pageOf(r.out),
    );
    assert.equal(all.filter((s) => s.color === RED).length, 0);
    const black = all.filter(
      (s) => s.color === '#000000' && within(s, VIEWPORT_1),
    );
    assert.ok(black.length >= 2);
    assert.ok(black.every((s) => s.width === 0.5));
    // Colour 3 keeps its own colour and the default lineweight.
    const green = all.filter((s) => s.color === GREEN);
    assert.ok(green.length > 0);
    assert.ok(green.every((s) => s.width === 0.25));
  });

  it('says screen colours were used when the table the layout names is not in the folder', async () => {
    const dir = folder(plotSheet({ plotStyles: 'plot.ctb' }));
    const r = await plot(dir, '--layout', 'Sheet', '--out', 'sheet.svg');
    assert.equal(r.code, 0, r.stdout);
    assert.match(String(r.out.colors), /screen colou?rs/);
    assert.match(String(r.out.colors), /plot\.ctb/);
    assert.match(String(r.out.colors), /not in the drawing's folder/);
    const all = strokes(
      readFileSync(join(dir, 'sheet.svg'), 'utf8'),
      pageOf(r.out),
    );
    assert.ok(all.some((s) => s.color === RED));
  });

  it('refuses a layout the drawing does not have, naming the ones it has', async () => {
    const dir = folder(plotSheet());
    const r = await plot(dir, '--layout', 'Nope', '--out', 'sheet.svg');
    assert.notEqual(r.code, 0);
    assert.equal(r.out.code, 'not_found');
    assert.match(String(r.out.message), /Sheet/);
  });

  it('refuses model space: it is not a layout to plot', async () => {
    const dir = folder(plotSheet());
    const r = await plot(dir, '--layout', 'Model', '--out', 'sheet.svg');
    assert.notEqual(r.code, 0);
    assert.match(String(r.out.message), /render/);
  });

  it('refuses a viewport clipped to an outline it cannot clip to, naming it', async () => {
    const dir = folder(plotSheet({ clipShape: true }));
    const r = await plot(dir, '--layout', 'Sheet', '--out', 'sheet.svg');
    assert.notEqual(r.code, 0);
    assert.equal(r.out.code, 'unsupported');
    assert.match(String(r.out.message), /Viewport 3/);
  });

  it('refuses a drawing with no layouts, plainly', async () => {
    const dir = folder(NO_LAYOUTS);
    const r = await plot(dir, '--layout', 'Sheet', '--out', 'sheet.svg');
    assert.notEqual(r.code, 0);
    assert.equal(r.out.code, 'not_found');
    assert.match(String(r.out.message), /no paper layouts/);
  });

  it('reads the same from a DWG copy: frozen layers, plot flags and the table it names', async () => {
    const ctb = writeCtb({ 1: { rgb: [0, 0, 0], lineweight: 0.5 } });
    const dir = folder(plotSheet({ plotStyles: 'plot.ctb' }), {
      'plot.ctb': ctb,
    });
    const c = await runBinary(
      ['convert', 'sheet.dxf', '--out', 'sheet.dwg'],
      dir,
    );
    assert.equal(c.code, 0, c.stdout);
    const r = await runBinary(
      ['plot', 'sheet.dwg', '--layout', 'Sheet', '--out', 'sheet.svg'],
      dir,
    );
    assert.equal(r.code, 0, r.stdout);
    const out = body(r.stdout);
    assert.match(String(out.colors), /plot style table plot\.ctb/);
    assert.deepEqual(
      rowsOf(out, 'viewports').map((v) => [v.id, v.scale, v.frozen]),
      [
        [2, '1:10', 'G'],
        [3, '1:20', null],
      ],
    );
    const all = strokes(
      readFileSync(join(dir, 'sheet.svg'), 'utf8'),
      pageOf(out),
    );
    assert.equal(all.filter((s) => s.color === BLUE).length, 0);
    assert.equal(
      all.filter((s) => s.color === GREEN && within(s, VIEWPORT_1)).length,
      0,
    );
    assert.ok(all.some((s) => s.color === GREEN && within(s, VIEWPORT_2)));
  });

  it('refuses an --out that is not a PDF or SVG', async () => {
    const dir = folder(plotSheet());
    const r = await plot(dir, '--layout', 'Sheet', '--out', 'sheet.png');
    assert.equal(r.code, 2);
  });
});

describe('layouts', () => {
  it("lists each layout's viewports with box, scale and frozen layers", async () => {
    const dir = folder(plotSheet({ plotStyles: 'plot.ctb' }));
    const r = await runBinary(['layouts', 'sheet.dxf'], dir);
    assert.equal(r.code, 0, r.stdout);
    const out = body(r.stdout);
    const rows = rowsOf(out, 'viewports');
    assert.deepEqual(
      rows.map((v) => [v.layout, v.id, v.box, v.scale, v.frozen]),
      [
        ['Sheet', 2, '50,50,150,150', '1:10', 'G'],
        ['Sheet', 3, '250,50,350,150', '1:20', null],
      ],
    );
    assert.equal(rows[0]?.model_box, '0,0,1000,1000');
    const layouts = rowsOf(out, 'layouts');
    assert.deepEqual(
      layouts.map((l) => [l.name, l.viewports, l.plot_styles]),
      [['Sheet', 2, "plot.ctb (not in the drawing's folder)"]],
    );
  });

  it('says plainly when a drawing has no layouts', async () => {
    const dir = folder(NO_LAYOUTS);
    const r = await runBinary(['layouts', 'sheet.dxf'], dir);
    assert.equal(r.code, 0, r.stdout);
    const out = body(r.stdout);
    assert.match(String(out.summary), /no paper layouts/);
    assert.deepEqual(rowsOf(out, 'viewports'), []);
  });
});
