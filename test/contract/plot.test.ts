import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { inflateSync } from 'node:zlib';
import { type DxfDrawing, writeDxf } from '../fixtures/dxf.ts';
import {
  featureSheet,
  HEBREW_FLOOR_DRAWN,
  NO_LAYOUTS,
  plotSheet,
  VIEWPORT_1,
  VIEWPORT_2,
  writeCtb,
  writeStb,
} from '../fixtures/plot.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

const RED = '#ff0000';
const GREEN = '#00ff00';
const BLUE = '#0000ff';
const MAGENTA = '#ff00ff';
const CYAN = '#00ffff';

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

/** The objects of a PDF this tool wrote, by number: dictionary and stream. */
function pdfObjects(pdf: Buffer): Map<number, { dict: string; data: Buffer }> {
  const text = pdf.toString('latin1');
  const out = new Map<number, { dict: string; data: Buffer }>();
  for (const m of text.matchAll(/(\d+) 0 obj\n/g)) {
    const at = (m.index as number) + m[0].length;
    const end = text.indexOf('\nendobj', at);
    const body = text.slice(at, end);
    const s = body.indexOf('stream\n');
    if (s < 0) {
      out.set(Number(m[1]), { dict: body, data: Buffer.alloc(0) });
      continue;
    }
    const raw = pdf.subarray(at + s + 7, at + body.lastIndexOf('\nendstream'));
    out.set(Number(m[1]), {
      dict: body.slice(0, s),
      data: /FlateDecode/.test(body.slice(0, s)) ? inflateSync(raw) : raw,
    });
  }
  return out;
}

/**
 * The text a PDF draws, block by block, read back through each font's
 * ToUnicode map, as a viewer copies it: glyphs in drawing order.
 */
function pdfText(pdf: Buffer): string[] {
  const objects = pdfObjects(pdf);
  const page = [...objects.values()].find((o) =>
    /\/Type \/Page\b/.test(o.dict),
  );
  assert.ok(page, 'a page');
  const maps = new Map<string, Map<string, string>>();
  for (const m of page.dict.matchAll(/\/(F\d+) (\d+) 0 R/g)) {
    const font = objects.get(Number(m[2]));
    const uni = /\/ToUnicode (\d+) 0 R/.exec(font?.dict ?? '');
    assert.ok(uni, `a ToUnicode map for ${m[1]}`);
    const cmap = objects.get(Number(uni[1]))?.data.toString('latin1') ?? '';
    const map = new Map<string, string>();
    for (const e of cmap.matchAll(/<([0-9A-F]{4})> <([0-9A-F]+)>/g))
      map.set(
        e[1] as string,
        Buffer.from(e[2] as string, 'hex')
          .swap16()
          .toString('utf16le'),
      );
    maps.set(m[1] as string, map);
  }
  const contents = /\/Contents (\d+) 0 R/.exec(page.dict);
  const ops = objects.get(Number(contents?.[1]))?.data.toString('latin1') ?? '';
  const blocks: string[] = [];
  for (const bt of ops.matchAll(/BT ([\s\S]*?) ET/g)) {
    let text = '';
    for (const run of (bt[1] as string).matchAll(
      /\/(F\d+) [^<]*<([0-9A-F]*)> Tj/g,
    )) {
      const map = maps.get(run[1] as string);
      for (const g of (run[2] as string).match(/.{4}/g) ?? [])
        text += map?.get(g) ?? '\ufffd';
    }
    blocks.push(text);
  }
  return blocks;
}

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
    assert.match(content, /0 1 0 RG/, 'green strokes');
    assert.doesNotMatch(content, /0 0 1 RG/, 'no blue: N does not plot');
    // Text is drawn in an embedded font, and reads back as it was written.
    assert.match(text, /\/FontFile2 \d+ 0 R/);
    assert.ok(pdfText(pdf).includes('SHEET'));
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

  it('draws Hebrew right to left with its number in reading order, in an embedded font, and names what no font has', async () => {
    const dir = folder(featureSheet());
    const r = await plot(dir, '--layout', 'Sheet', '--out', 'sheet.pdf');
    assert.equal(r.code, 0, r.stdout);
    const pdf = readFileSync(join(dir, 'sheet.pdf'));
    assert.match(pdf.toString('latin1'), /\/FontName \/NotoSansHebrew-Regular/);
    const texts = pdfText(pdf);
    assert.ok(texts.includes(HEBREW_FLOOR_DRAWN), texts.join(' | '));
    // The character no font has is left out, never drawn as a question mark.
    assert.ok(texts.includes('Z'), texts.join(' | '));
    assert.ok(texts.every((t) => !/[?\ufffd]/.test(t)));
    assert.match(
      String(r.out.texts_missing_characters),
      /texts: 1, characters: 1/,
    );
    assert.match(String(r.out.fonts), /embedded .*NotoSansHebrew-Regular/);
  });

  it('fills solid hatches and draws pattern hatches as their lines, never as outlines', async () => {
    const dir = folder(featureSheet());
    const r = await plot(dir, '--layout', 'Sheet', '--out', 'sheet.svg');
    assert.equal(r.code, 0, r.stdout);
    const svg = readFileSync(join(dir, 'sheet.svg'), 'utf8');
    assert.equal(
      [...svg.matchAll(/fill="#ff0000" fill-rule="evenodd"/g)].length,
      1,
      'the solid hatch, filled',
    );
    const green = strokes(svg, pageOf(r.out)).filter((s) => s.color === GREEN);
    // Level lines 5 apart across the 40 by 40 square: y = 10, 15, ... 45.
    assert.equal(green.length, 8);
    for (const s of green) {
      assert.deepEqual(
        s.points.map((p) => p[0]).sort((a, b) => a - b),
        [60, 100],
      );
      assert.equal(s.points[0]?.[1], s.points[1]?.[1]);
    }
    assert.match(String(r.out.hatches), /solid, filled: 2/);
    assert.match(
      String(r.out.hatches),
      /pattern, drawn as its pattern lines: 1/,
    );
  });

  it('plots a transparent hatch with its transparency, and a text background over the lines behind it', async () => {
    const dir = folder(featureSheet());
    const r = await plot(dir, '--layout', 'Sheet', '--out', 'sheet.svg');
    assert.equal(r.code, 0, r.stdout);
    const svg = readFileSync(join(dir, 'sheet.svg'), 'utf8');
    const half =
      /fill="#00ff00" fill-rule="evenodd" fill-opacity="([\d.]+)"/.exec(svg);
    assert.ok(half, 'the half transparent hatch');
    assert.ok(Math.abs(Number(half[1]) - 0.5) < 0.02);
    assert.match(String(r.out.transparency), /transparency: 1/);
    // The note's mask is drawn after the dashed line drawn before it, and
    // before the frame line drawn after it and the text.
    const mask = svg.indexOf('fill="#ffffff" stroke="none"');
    assert.ok(mask > svg.lastIndexOf('stroke="#0000ff"'));
    assert.ok(mask < svg.indexOf('stroke="#ff00ff"'));
    assert.ok(mask < svg.indexOf('>NOTE<'));
    // It spans the text as laid, not the 20 wide column the note may wrap
    // to: past the text by the border, (1.5 - 1) / 2 of the height, each side.
    const ring =
      /<path d="M([\d.]+) [\d.]+L([\d.]+) [\d.]+L[^"]*" fill="#ffffff" stroke="none"/.exec(
        svg,
      );
    assert.ok(ring);
    const maskWidth = Number(ring[2]) - Number(ring[1]);
    assert.ok(maskWidth > 2 && maskWidth < 18, String(maskWidth));
    assert.match(String(r.out.text_backgrounds), /drawn: 1/);

    const p = await plot(dir, '--layout', 'Sheet', '--out', 'sheet.pdf');
    assert.equal(p.code, 0, p.stdout);
    assert.match(
      readFileSync(join(dir, 'sheet.pdf')).toString('latin1'),
      /\/Type \/ExtGState \/ca 0\.5\d* \/CA 0\.5\d*/,
    );
  });

  it("draws a line on a dashed layer with its linetype's dashes", async () => {
    const dir = folder(featureSheet());
    const r = await plot(dir, '--layout', 'Sheet', '--out', 'sheet.svg');
    assert.equal(r.code, 0, r.stdout);
    const blue = strokes(
      readFileSync(join(dir, 'sheet.svg'), 'utf8'),
      pageOf(r.out),
    ).filter((s) => s.color === BLUE);
    // 90 long, dashes of 10 with gaps of 5: six dashes.
    assert.deepEqual(
      blue.map((s) => s.points.map((p) => p[0])),
      [
        [10, 20],
        [25, 35],
        [40, 50],
        [55, 65],
        [70, 80],
        [85, 95],
      ],
    );
    assert.match(String(r.out.linetypes), /dashes: 1/);
  });

  it('maps named plot styles through the .stb the layout names, from DXF and from a DWG copy', async () => {
    const stb = writeStb({ Heavy: { rgb: [0, 0, 128], lineweight: 0.7 } });
    const dir = folder(featureSheet({ plotStyles: 'named.stb' }), {
      'named.stb': stb,
    });
    const r = await plot(dir, '--layout', 'Sheet', '--out', 'sheet.svg');
    assert.equal(r.code, 0, r.stdout);
    assert.match(String(r.out.colors), /named plot style table named\.stb/);
    const svg = readFileSync(join(dir, 'sheet.svg'), 'utf8');
    // Layer A names Heavy: its hatch and text plot navy; G names none.
    assert.equal([...svg.matchAll(/fill="#000080"/g)].length, 2);
    assert.doesNotMatch(svg, /#ff0000/);
    assert.match(svg, /stroke="#00ff00"/);

    const plain = folder(
      featureSheet({ plotStyles: 'named.stb', hatches: false }),
      {
        'named.stb': stb,
      },
    );
    const c = await runBinary(
      ['convert', 'sheet.dxf', '--out', 'sheet.dwg'],
      plain,
    );
    assert.equal(c.code, 0, c.stdout);
    const d = await runBinary(
      ['plot', 'sheet.dwg', '--layout', 'Sheet', '--out', 'sheet.svg'],
      plain,
    );
    assert.equal(d.code, 0, d.stdout);
    const dwgSvg = readFileSync(join(plain, 'sheet.svg'), 'utf8');
    assert.match(dwgSvg, /<text[^>]*fill="#000080"/);
  });

  it('says screen colours were used when the named table is not in the folder', async () => {
    const dir = folder(featureSheet({ plotStyles: 'named.stb' }));
    const r = await plot(dir, '--layout', 'Sheet', '--out', 'sheet.svg');
    assert.equal(r.code, 0, r.stdout);
    assert.match(
      String(r.out.colors),
      /screen colou?rs.*named\.stb.*not in the drawing's folder/,
    );
  });

  it('leaves out the layers --hide-layers names, as if frozen everywhere, an insert on one with all it holds', async () => {
    const dir = folder(plotSheet());
    const r = await plot(
      dir,
      '--layout',
      'Sheet',
      '--out',
      'sheet.svg',
      '--hide-layers',
      'G',
    );
    assert.equal(r.code, 0, r.stdout);
    const all = strokes(
      readFileSync(join(dir, 'sheet.svg'), 'utf8'),
      pageOf(r.out),
    );
    const two = all.filter((s) => within(s, VIEWPORT_2));
    assert.equal(all.filter((s) => s.color === GREEN).length, 0);
    assert.ok(
      two.some((s) => s.color === RED),
      'A still plots',
    );
    // The block's line on A goes with the insert on G.
    assert.equal(
      two.filter(
        (s) =>
          s.color === RED &&
          s.points.every((p) => Math.abs(p[1] - 82.5) < 1e-3),
      ).length,
      0,
    );
    assert.match(
      String(r.out.layers_chosen),
      /--hide-layers left out 1 layer: G/,
    );
    // A viewport's own frozen list is reported as before.
    assert.deepEqual(
      rowsOf(r.out, 'viewports').map((v) => v.frozen),
      ['G', null],
    );
  });

  it('plots only the layers --only-layers names', async () => {
    const dir = folder(plotSheet());
    const r = await plot(
      dir,
      '--layout',
      'Sheet',
      '--out',
      'sheet.svg',
      '--only-layers',
      ' G ',
    );
    assert.equal(r.code, 0, r.stdout);
    const all = strokes(
      readFileSync(join(dir, 'sheet.svg'), 'utf8'),
      pageOf(r.out),
    );
    assert.equal(all.filter((s) => s.color === RED).length, 0, 'no A');
    assert.ok(
      all.some((s) => s.color === GREEN && within(s, VIEWPORT_2)),
      'G in viewport 2',
    );
    assert.equal(
      all.filter((s) => s.color === GREEN && within(s, VIEWPORT_1)).length,
      0,
      'G stays frozen in viewport 1',
    );
    assert.match(
      String(r.out.layers_chosen),
      /--only-layers plotted 1 layer: G; \d+ layers left out in all/,
    );
  });

  it('refuses a layer name the drawing does not have, listing the layers it has', async () => {
    const dir = folder(plotSheet());
    for (const flag of ['--hide-layers', '--only-layers']) {
      const r = await plot(
        dir,
        '--layout',
        'Sheet',
        '--out',
        'sheet.svg',
        flag,
        'G,Nope,a',
      );
      assert.notEqual(r.code, 0);
      assert.equal(r.out.code, 'not_found');
      const message = String(r.out.message);
      assert.match(message, /does not have: Nope, a\./);
      assert.match(message, /Its layers: .*\bA\b.*\bG\b/);
    }
  });

  it('applies the table --plot-style names, in place of the one the layout names, and says so', async () => {
    const ctb = writeCtb({ 1: { rgb: [0, 0, 0], lineweight: 0.5 } });
    const dir = folder(plotSheet());
    mkdirSync(join(dir, 'pens'));
    writeFileSync(join(dir, 'pens', 'office.ctb'), ctb);
    const r = await plot(
      dir,
      '--layout',
      'Sheet',
      '--out',
      'sheet.svg',
      '--plot-style',
      'pens/office.ctb',
    );
    assert.equal(r.code, 0, r.stdout);
    assert.match(
      String(r.out.colors),
      /colour-dependent plot style table office\.ctb, from --plot-style \(the layout names none\)/,
    );
    const all = strokes(
      readFileSync(join(dir, 'sheet.svg'), 'utf8'),
      pageOf(r.out),
    );
    assert.equal(all.filter((s) => s.color === RED).length, 0);
    assert.ok(
      all.some(
        (s) =>
          s.color === '#000000' && s.width === 0.5 && within(s, VIEWPORT_1),
      ),
    );

    // In place of the table the layout names, even when the folder holds it.
    const named = folder(plotSheet({ plotStyles: 'plot.ctb' }), {
      'plot.ctb': writeCtb({ 1: { rgb: [0, 0, 255] } }),
      'office.ctb': ctb,
    });
    const o = await plot(
      named,
      '--layout',
      'Sheet',
      '--out',
      'sheet.svg',
      '--plot-style',
      'office.ctb',
    );
    assert.equal(o.code, 0, o.stdout);
    assert.match(String(o.out.colors), /in place of plot\.ctb/);
    assert.doesNotMatch(
      readFileSync(join(named, 'sheet.svg'), 'utf8'),
      /stroke="#0000ff"/,
    );
  });

  it('refuses a --plot-style that is missing, not a table, or of the other kind', async () => {
    const dir = folder(plotSheet(), {
      'pens.txt': Buffer.from('pens'),
      'swapped.ctb': writeStb({ Heavy: { rgb: [0, 0, 0] } }),
    });
    const missing = await plot(
      dir,
      '--layout',
      'Sheet',
      '--out',
      'a.svg',
      '--plot-style',
      'none.ctb',
    );
    assert.equal(missing.out.code, 'not_found');
    assert.match(String(missing.out.message), /none\.ctb/);
    const text = await plot(
      dir,
      '--layout',
      'Sheet',
      '--out',
      'b.svg',
      '--plot-style',
      'pens.txt',
    );
    assert.equal(text.code, 2);
    const swapped = await plot(
      dir,
      '--layout',
      'Sheet',
      '--out',
      'c.svg',
      '--plot-style',
      'swapped.ctb',
    );
    assert.equal(swapped.out.code, 'damaged');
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
