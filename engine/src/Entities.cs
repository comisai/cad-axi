using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using ACadSharp;
using ACadSharp.Entities;
using ACadSharp.XData;
using CSMath;

namespace CadAxi.Engine;

// One entity record: what every entity has, then the geometry and text the
// front end needs for its kind. Angles are radians. Points are in the
// entity's own coordinate system where AutoCAD keeps them so (arcs, circles,
// polylines, text, inserts), with the normal that defines it; the front end
// turns them into world coordinates.
internal static class Entities
{
    public static void Write(Records rec, Entity e, string owner, bool unitEvidenceOnly)
    {
        rec.Write("entity", w =>
        {
            w.WriteString("h", e.Handle.ToString("X"));
            w.WriteString("kind", Reader.KindOf(e));
            w.WriteString("layer", e.Layer?.Name ?? "");
            w.WriteString("owner", owner);
            Json.Color(w, e.Color);
            w.WriteString("lt", e.LineType?.Name ?? "ByLayer");
            if (double.IsFinite(e.LineTypeScale) && e.LineTypeScale != 1) w.WriteNumber("lts", e.LineTypeScale);
            if (e.IsInvisible) w.WriteBoolean("invisible", true);
            // Hundredths of a millimetre; -2 by block, -3 the default. Left
            // out when by layer.
            if (e.LineWeight != ACadSharp.LineWeightType.ByLayer) w.WriteNumber("lw", (short)e.LineWeight);
            // Transparency in percent, 0 opaque to 90; 100 by block; absent by layer.
            if (!e.Transparency.IsByLayer) w.WriteNumber("tr", e.Transparency.Value);
            // A named plot style of the entity's own: its name, or "?" when
            // the name is not found; by block as "ByBlock".
            if (e.PlotStyle == PlotStyleType.PlotstyleById)
                w.WriteString("pstyle", e.Document is { } d && Reader.PlotStyleNames(d).GetValueOrDefault(e.PlotStyleHandle) is { } n ? n : "?");
            else if (e.PlotStyle == PlotStyleType.ByBlock) w.WriteString("pstyle", "ByBlock");
            if (!unitEvidenceOnly) Xdata(w, e);
            Geometry(w, e, unitEvidenceOnly);
        });
    }

    private static void Normal(Utf8JsonWriter w, XYZ n)
    {
        if (n.X == 0 && n.Y == 0 && n.Z == 1) return;
        Json.Point(w, "n", n);
    }

    private static void Geometry(Utf8JsonWriter w, Entity e, bool unitEvidenceOnly)
    {
        switch (e)
        {
            case UnknownEntity:
                w.WriteBoolean("unknown", true);
                break;
            case ProxyEntity p:
                w.WriteBoolean("proxy", true);
                w.WriteString("class", p.DxfClass?.DxfName ?? "");
                break;
            case Line l:
                Json.Point(w, "a", l.StartPoint);
                Json.Point(w, "b", l.EndPoint);
                break;
            case Arc a:
                Json.Point(w, "c", a.Center);
                Json.Num(w, "r", a.Radius);
                Json.Num(w, "a0", a.StartAngle);
                Json.Num(w, "a1", a.EndAngle);
                Normal(w, a.Normal);
                break;
            case Circle c:
                Json.Point(w, "c", c.Center);
                Json.Num(w, "r", c.Radius);
                Normal(w, c.Normal);
                break;
            case Ellipse el:
                Json.Point(w, "c", el.Center);
                Json.Point(w, "major", el.MajorAxisEndPoint);
                Json.Num(w, "ratio", el.RadiusRatio);
                Json.Num(w, "t0", el.StartParameter);
                Json.Num(w, "t1", el.EndParameter);
                Normal(w, el.Normal);
                break;
            case LwPolyline p:
                w.WriteStartArray("pts");
                foreach (var v in p.Vertices) Json.Point2(w, v.Location);
                w.WriteEndArray();
                w.WriteStartArray("bulges");
                foreach (var v in p.Vertices) Json.Value(w, v.Bulge);
                w.WriteEndArray();
                w.WriteBoolean("closed", p.IsClosed);
                if (p.Elevation != 0) Json.Num(w, "elev", p.Elevation);
                Normal(w, p.Normal);
                break;
            case Polyline2D p:
                w.WriteStartArray("pts");
                foreach (var v in p.Vertices) Json.PointValue(w, v.Location);
                w.WriteEndArray();
                w.WriteStartArray("bulges");
                foreach (var v in p.Vertices) Json.Value(w, v.Bulge);
                w.WriteEndArray();
                w.WriteBoolean("closed", p.IsClosed);
                if (p.Elevation != 0) Json.Num(w, "elev", p.Elevation);
                Normal(w, p.Normal);
                break;
            case Polyline3D p:
                w.WriteStartArray("pts");
                foreach (var v in p.Vertices) Json.PointValue(w, v.Location);
                w.WriteEndArray();
                w.WriteBoolean("closed", p.IsClosed);
                w.WriteBoolean("d3", true);
                break;
            case Spline s:
                w.WriteNumber("degree", s.Degree);
                w.WriteBoolean("closed", s.IsClosed);
                w.WriteBoolean("periodic", s.IsPeriodic);
                w.WriteStartArray("ctrl");
                foreach (var c in s.ControlPoints) Json.PointValue(w, c);
                w.WriteEndArray();
                w.WriteStartArray("knots");
                foreach (var k in s.Knots) Json.Value(w, k);
                w.WriteEndArray();
                w.WriteStartArray("weights");
                foreach (var k in s.Weights) Json.Value(w, k);
                w.WriteEndArray();
                w.WriteStartArray("fit");
                foreach (var c in s.FitPoints) Json.PointValue(w, c);
                w.WriteEndArray();
                Normal(w, s.Normal);
                if (unitEvidenceOnly) break;
                // The rest of what a spline holds, so that a write that
                // changes it is seen: flags, tangents and tolerances.
                w.WriteNumber("flags", (int)s.Flags);
                // The "fit method" and "uses knot parameter" bits are stored
                // from 2013 only, and follow from the fit points and the
                // parametrization, which are compared themselves.
                w.WriteNumber("flags1", (int)(s.Flags1 & ~(SplineFlags1.MethodFitPoints | SplineFlags1.UseKnotParameter)));
                w.WriteNumber("kp", (int)s.KnotParametrization);
                Json.Point(w, "tan0", s.StartTangent, lenient: true);
                Json.Point(w, "tan1", s.EndTangent, lenient: true);
                Json.Num(w, "ktol", Json.Safe(s.KnotTolerance));
                Json.Num(w, "ctol", Json.Safe(s.ControlPointTolerance));
                Json.Num(w, "ftol", Json.Safe(s.FitTolerance));
                break;
            case Point pt:
                Json.Point(w, "at", pt.Location);
                break;
            case AttributeDefinition ad:
                w.WriteString("tag", ad.Tag ?? "");
                w.WriteString("prompt", ad.Prompt ?? "");
                Text(w, ad);
                break;
            case TextEntity t:
                Text(w, t);
                break;
            case MText m:
                w.WriteString("raw", m.Value ?? "");
                Json.Point(w, "at", m.InsertPoint);
                Json.Num(w, "height", m.Height);
                Json.Num(w, "rot", Json.Safe(m.Rotation));
                w.WriteString("style", m.Style?.Name ?? "");
                Json.Num(w, "width", Json.Safe(m.RectangleWidth));
                w.WriteNumber("attach", (int)m.AttachmentPoint);
                // A background fill or mask: 1 its own colour, 2 the drawing
                // window's colour, and how far it reaches past the text.
                var fill = m.BackgroundFillFlags & (BackgroundFillFlags.UseBackgroundFillColor | BackgroundFillFlags.UseDrawingWindowColor);
                if (!unitEvidenceOnly && fill != BackgroundFillFlags.None)
                {
                    w.WriteNumber("bg", (int)fill);
                    if (!fill.HasFlag(BackgroundFillFlags.UseDrawingWindowColor))
                    {
                        var c = m.BackgroundColor;
                        w.WriteNumber("bg_color", c.IsTrueColor ? c.GetApproxIndex() : c.Index);
                        if (c.IsTrueColor) w.WriteString("bg_rgb", $"#{c.R:x2}{c.G:x2}{c.B:x2}");
                    }
                    Json.Num(w, "bg_scale", Json.Safe(m.BackgroundScale));
                }
                Normal(w, m.Normal);
                break;
            case TableEntity table:
                w.WriteString("block", table.Block?.Name ?? "");
                Json.Point(w, "at", table.InsertPoint);
                break;
            case Insert i:
                w.WriteString("block", i.Block?.Name ?? "");
                if (unitEvidenceOnly)
                {
                    if (double.IsFinite(i.XScale)) w.WriteNumber("sx", i.XScale);
                    if (double.IsFinite(i.YScale)) w.WriteNumber("sy", i.YScale);
                    if (double.IsFinite(i.ZScale)) w.WriteNumber("sz", i.ZScale);
                    break;
                }
                Json.Point(w, "at", i.InsertPoint);
                Json.Num(w, "sx", i.XScale);
                Json.Num(w, "sy", i.YScale);
                Json.Num(w, "sz", i.ZScale);
                Json.Num(w, "rot", i.Rotation);
                Normal(w, i.Normal);
                if (i.ColumnCount > 1 || i.RowCount > 1)
                {
                    w.WriteNumber("cols", i.ColumnCount);
                    w.WriteNumber("rows", i.RowCount);
                    Json.Num(w, "cs", i.ColumnSpacing);
                    Json.Num(w, "rs", i.RowSpacing);
                }
                w.WriteStartArray("attribs");
                foreach (var a in i.Attributes)
                {
                    w.WriteStartObject();
                    w.WriteString("h", a.Handle.ToString("X"));
                    w.WriteString("tag", a.Tag ?? "");
                    w.WriteString("layer", a.Layer?.Name ?? "");
                    Text(w, a);
                    w.WriteEndObject();
                }
                w.WriteEndArray();
                break;
            case Dimension d:
                w.WriteString("block", d.Block?.Name ?? "");
                w.WriteString("text", d.Text ?? "");
                Json.Point(w, "at", d.TextMiddlePoint, lenient: true);
                try
                {
                    var m = d.Measurement;
                    if (double.IsFinite(m)) w.WriteNumber("measurement", m);
                    if (d is DimensionAligned or DimensionRadius or DimensionDiameter or DimensionArc)
                    {
                        w.WriteString("measurement_kind", "length");
                        var style = d.GetActiveDimensionStyle();
                        if (style is not null)
                        {
                            if (double.IsFinite(style.LinearScaleFactor))
                                w.WriteNumber("dimension_factor", style.LinearScaleFactor);
                            w.WriteString("dimension_suffix", style.Suffix);
                        }
                    }
                    else if (d is DimensionAngular2Line or DimensionAngular3Pt)
                        w.WriteString("measurement_kind", "angle");
                }
                catch (Exception) { /* not every dimension kind can measure itself */ }
                if (!unitEvidenceOnly) Dimension(w, d);
                break;
            case Hatch hatch:
                w.WriteString("pattern", hatch.Pattern?.Name ?? "");
                w.WriteBoolean("solid", hatch.IsSolid);
                if (hatch.GradientColor is { Enabled: true }) w.WriteBoolean("gradient", true);
                // Pattern lines as stored, scaled and turned: angle, base
                // point, offset, then the dash lengths.
                if (!hatch.IsSolid && !unitEvidenceOnly && hatch.Pattern?.Lines is { Count: > 0 } lines)
                {
                    w.WriteStartArray("plines");
                    foreach (var pl in lines.Take(64))
                    {
                        w.WriteStartArray();
                        Json.Value(w, pl.Angle);
                        Json.Value(w, pl.BasePoint.X);
                        Json.Value(w, pl.BasePoint.Y);
                        Json.Value(w, pl.Offset.X);
                        Json.Value(w, pl.Offset.Y);
                        foreach (var dash in pl.DashLengths.Take(32)) Json.Value(w, dash);
                        w.WriteEndArray();
                    }
                    w.WriteEndArray();
                }
                if (hatch.Elevation != 0) Json.Num(w, "elev", hatch.Elevation);
                Normal(w, hatch.Normal);
                w.WriteStartArray("loops");
                foreach (var path in hatch.Paths)
                {
                    w.WriteStartArray();
                    try
                    {
                        foreach (var p in path.GetPoints(16))
                        {
                            w.WriteStartArray();
                            Json.Value(w, p.X);
                            Json.Value(w, p.Y);
                            w.WriteEndArray();
                        }
                    }
                    catch (EngineError) { throw; }
                    catch (Exception) { /* a boundary that cannot be flattened is left empty */ }
                    w.WriteEndArray();
                }
                w.WriteEndArray();
                if (!unitEvidenceOnly) HatchContent(w, hatch);
                break;
            case Solid s:
                Corners(w, s.FirstCorner, s.SecondCorner, s.ThirdCorner, s.FourthCorner);
                Normal(w, s.Normal);
                break;
            case Face3D f:
                Corners(w, f.FirstCorner, f.SecondCorner, f.ThirdCorner, f.FourthCorner);
                break;
            case Leader leader:
                w.WriteStartArray("pts");
                foreach (var v in leader.Vertices) Json.PointValue(w, v);
                w.WriteEndArray();
                break;
            case RasterImage image:
                Json.Point(w, "at", image.InsertPoint);
                Json.Point(w, "u", image.UVector);
                Json.Point(w, "v", image.VVector);
                w.WriteStartArray("size");
                Json.Value(w, image.Size.X);
                Json.Value(w, image.Size.Y);
                w.WriteEndArray();
                w.WriteBoolean("path_present", !string.IsNullOrEmpty(image.Definition?.FileName));
                if (unitEvidenceOnly) break;
                // The definition it shows, and a digest of the rest: clip,
                // display flags, brightness, contrast and fade.
                w.WriteString("imagedef", image.Definition?.Handle.ToString("X") ?? "");
                w.WriteString("sig", Objects.Digest(image, typeof(Entity), ImagePlaced));
                break;
            case Viewport vp:
                // Unit evidence reads every viewport too, so `info` can say
                // which model box each one shows; a damaged number there is
                // left out instead of failing the whole read.
                if (unitEvidenceOnly)
                {
                    Json.Point(w, "c", vp.Center, lenient: true);
                    if (double.IsFinite(vp.Width)) w.WriteNumber("w", vp.Width);
                    if (double.IsFinite(vp.Height)) w.WriteNumber("ht", vp.Height);
                    if (double.IsFinite(vp.ViewCenter.X) && double.IsFinite(vp.ViewCenter.Y))
                        Json.Point2Named(w, "view", vp.ViewCenter);
                    if (double.IsFinite(vp.ViewHeight)) w.WriteNumber("view_height", vp.ViewHeight);
                }
                else
                {
                    Json.Point(w, "c", vp.Center);
                    Json.Num(w, "w", vp.Width);
                    Json.Num(w, "ht", vp.Height);
                    Json.Point2Named(w, "view", vp.ViewCenter);
                    Json.Num(w, "view_height", vp.ViewHeight);
                }
                w.WriteNumber("id", vp.Id);
                // The view centre is in display coordinates around the target,
                // turned by the twist; the front end maps it to model space only
                // for an untwisted plan view.
                if (double.IsFinite(vp.TwistAngle) && vp.TwistAngle != 0) w.WriteNumber("twist", vp.TwistAngle);
                if (vp.ViewTarget.X != 0 || vp.ViewTarget.Y != 0 || vp.ViewTarget.Z != 0)
                    Json.Point(w, "target", vp.ViewTarget, lenient: true);
                if (vp.ViewDirection.X != 0 || vp.ViewDirection.Y != 0 || vp.ViewDirection.Z != 1)
                    Json.Point(w, "view_dir", vp.ViewDirection, lenient: true);
                // What a plot of the layout needs: the layers frozen in this
                // viewport only, and whether it is off, clipped to a shape
                // other than its rectangle, or a perspective view.
                if (vp.FrozenLayers.Count > 0)
                {
                    w.WriteStartArray("frozen");
                    var named = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    foreach (var layer in vp.FrozenLayers)
                        if (layer?.Name is { } name && named.Add(name)) w.WriteStringValue(name);
                    w.WriteEndArray();
                }
                if (vp.Status.HasFlag(ViewportStatusFlags.ViewportOff)) w.WriteBoolean("off", true);
                if (vp.Status.HasFlag(ViewportStatusFlags.NonRectangularClipping)) w.WriteBoolean("clip_shape", true);
                if (vp.Status.HasFlag(ViewportStatusFlags.PerspectiveMode)) w.WriteBoolean("perspective", true);
                if (!unitEvidenceOnly && vp.VisualStyle is { } shown)
                    w.WriteString("vstyle", shown.Handle.ToString("X"));
                break;
        }
    }

    // Everything a dimension holds besides its picture, which is the block
    // it names: its kind, style, definition points, angles and text placing.
    private static void Dimension(Utf8JsonWriter w, Dimension d)
    {
        w.WriteNumber("dtype", (int)d.Flags);
        w.WriteString("dimstyle", d.Style?.Name ?? "");
        Json.Point(w, "def", d.DefinitionPoint, lenient: true);
        Json.Point(w, "ins", d.InsertionPoint, lenient: true);
        Json.Num(w, "trot", Json.Safe(d.TextRotation));
        Json.Num(w, "hdir", Json.Safe(d.HorizontalDirection));
        w.WriteNumber("dattach", (int)d.AttachmentPoint);
        Json.Num(w, "lsf", Json.Safe(d.LineSpacingFactor));
        w.WriteNumber("lss", (int)d.LineSpacingStyle);
        if (d.FlipArrow1) w.WriteBoolean("flip1", true);
        if (d.FlipArrow2) w.WriteBoolean("flip2", true);
        Normal(w, d.Normal);
        switch (d)
        {
            case DimensionLinear l:
                Json.Point(w, "p1", l.FirstPoint, lenient: true);
                Json.Point(w, "p2", l.SecondPoint, lenient: true);
                Json.Num(w, "drot", Json.Safe(l.Rotation));
                Json.Num(w, "erot", Json.Safe(l.ExtLineRotation));
                break;
            case DimensionAligned al:
                Json.Point(w, "p1", al.FirstPoint, lenient: true);
                Json.Point(w, "p2", al.SecondPoint, lenient: true);
                Json.Num(w, "erot", Json.Safe(al.ExtLineRotation));
                break;
            case DimensionAngular2Line a2:
                Json.Point(w, "p1", a2.FirstPoint, lenient: true);
                Json.Point(w, "p2", a2.SecondPoint, lenient: true);
                Json.Point(w, "vertex", a2.AngleVertex, lenient: true);
                Json.Point(w, "arcpt", a2.DimensionArc, lenient: true);
                break;
            case DimensionAngular3Pt a3:
                Json.Point(w, "p1", a3.FirstPoint, lenient: true);
                Json.Point(w, "p2", a3.SecondPoint, lenient: true);
                Json.Point(w, "vertex", a3.AngleVertex, lenient: true);
                break;
            case DimensionRadius r:
                Json.Point(w, "vertex", r.AngleVertex, lenient: true);
                Json.Num(w, "leader", Json.Safe(r.LeaderLength));
                break;
            case DimensionDiameter dd:
                Json.Point(w, "vertex", dd.AngleVertex, lenient: true);
                Json.Num(w, "leader", Json.Safe(dd.LeaderLength));
                break;
            case DimensionOrdinate o:
                Json.Point(w, "feature", o.FeatureLocation, lenient: true);
                Json.Point(w, "leader_end", o.LeaderEndpoint, lenient: true);
                break;
            case DimensionArc arc:
                Json.Point(w, "p1", arc.FirstPoint, lenient: true);
                Json.Point(w, "p2", arc.SecondPoint, lenient: true);
                Json.Point(w, "arc_center", arc.Center, lenient: true);
                Json.Num(w, "arc_a0", Json.Safe(arc.StartAngle));
                Json.Num(w, "arc_a1", Json.Safe(arc.EndAngle));
                if (arc.IsPartial) w.WriteBoolean("partial", true);
                if (arc.HasLeader) w.WriteBoolean("has_leader", true);
                Json.Point(w, "lp1", arc.LeaderPoint1, lenient: true);
                Json.Point(w, "lp2", arc.LeaderPoint2, lenient: true);
                break;
        }
    }

    // A hatch's settings, and digests of its exact boundary edges, pattern
    // lines, gradient and seed points. The digests keep the record small
    // however many edges a boundary has; the flattened loops above are for
    // drawing. `sig` covers all of it. `shape` covers all but the positions,
    // which `npts` and `psum` sum up, so that a move can be checked: the
    // shape must stay and the sum must shift by the offset times the count.
    private static void HatchContent(Utf8JsonWriter w, Hatch h)
    {
        w.WriteNumber("ptype", (int)h.PatternType);
        Json.Num(w, "pangle", Json.Safe(h.PatternAngle));
        Json.Num(w, "pscale", Json.Safe(h.PatternScale));
        if (h.IsDouble) w.WriteBoolean("double", true);
        if (h.IsAssociative) w.WriteBoolean("assoc", true);
        w.WriteNumber("hstyle", (int)h.Style);
        w.WriteNumber("npaths", h.Paths.Count);
        w.WriteNumber("nedges", h.Paths.Sum(p => p.Edges.Count));
        var b = new HatchDigest();
        foreach (var path in h.Paths)
        {
            b.Word($"path {(int)path.Flags}\n");
            foreach (var edge in path.Edges)
            {
                switch (edge)
                {
                    case Hatch.BoundaryPath.Polyline pl:
                        b.Word(pl.IsClosed ? "P 1" : "P 0");
                        foreach (var v in pl.Vertices)
                        {
                            b.Position(v.X, v.Y);
                            b.Value(v.Z);
                        }
                        break;
                    case Hatch.BoundaryPath.Line ln:
                        b.Word("L");
                        b.Position(ln.Start.X, ln.Start.Y);
                        b.Position(ln.End.X, ln.End.Y);
                        break;
                    case Hatch.BoundaryPath.Arc ar:
                        b.Word("A");
                        b.Position(ar.Center.X, ar.Center.Y);
                        b.Value(ar.Radius, ar.StartAngle, ar.EndAngle, ar.CounterClockWise ? 1 : 0);
                        break;
                    case Hatch.BoundaryPath.Ellipse el:
                        b.Word("E");
                        b.Position(el.Center.X, el.Center.Y);
                        b.Value(el.MajorAxisEndPoint.X, el.MajorAxisEndPoint.Y,
                            el.RadiusRatio, el.StartAngle, el.EndAngle, el.CounterClockWise ? 1 : 0);
                        break;
                    case Hatch.BoundaryPath.Spline sp:
                        b.Word("S");
                        b.Value(sp.Degree, sp.IsRational ? 1 : 0, sp.IsPeriodic ? 1 : 0);
                        b.Word(" k");
                        foreach (var k in sp.Knots) b.Value(k);
                        b.Word(" c");
                        foreach (var c in sp.ControlPoints)
                        {
                            b.Position(c.X, c.Y);
                            b.Value(c.Z);
                        }
                        b.Word(" f");
                        foreach (var f in sp.FitPoints) b.Position(f.X, f.Y);
                        b.Word(" t");
                        b.Value(sp.StartTangent.X, sp.StartTangent.Y, sp.EndTangent.X, sp.EndTangent.Y);
                        break;
                    default:
                        b.Word("?" + edge.GetType().Name);
                        break;
                }
                b.Word("\n");
            }
            b.Word("bound");
            foreach (var e in path.Entities) b.Word(" " + e.Handle.ToString("X"));
            b.Word("\n");
        }
        b.Word($"pattern {h.Pattern?.Name}\n");
        foreach (var line in h.Pattern?.Lines ?? [])
        {
            b.Word("pl");
            b.Position(line.BasePoint.X, line.BasePoint.Y);
            b.Value(line.Angle, line.Offset.X, line.Offset.Y);
            foreach (var dash in line.DashLengths) b.Value(dash);
            b.Word("\n");
        }
        var g = h.GradientColor;
        if (g is not null && g.Enabled)
        {
            b.Word($"gradient {g.Name}");
            b.Value(g.Angle, g.Shift, g.IsSingleColorGradient ? 1 : 0, g.ColorTint);
            foreach (var c in g.Colors)
            {
                b.Value(c.Value);
                b.Word(c.Color.IsTrueColor ? $" #{c.Color.R:x2}{c.Color.G:x2}{c.Color.B:x2}" : $" {c.Color.Index}");
            }
            b.Word("\n");
        }
        b.Word("seeds");
        foreach (var s in h.SeedPoints) b.Position(s.X, s.Y);
        w.WriteString("sig", Digest(b.All.ToString()));
        w.WriteString("shape", Digest(b.Shape.ToString()));
        w.WriteNumber("npts", b.Count);
        w.WriteStartArray("psum");
        Json.Value(w, b.SumX);
        Json.Value(w, b.SumY);
        w.WriteEndArray();
    }

    private sealed class HatchDigest
    {
        public StringBuilder All { get; } = new();
        public StringBuilder Shape { get; } = new();
        public int Count { get; private set; }
        public double SumX { get; private set; }
        public double SumY { get; private set; }

        public void Word(string text)
        {
            All.Append(text);
            Shape.Append(text);
        }

        public void Value(params double[] values)
        {
            Nums(All, values);
            Nums(Shape, values);
        }

        public void Position(double x, double y)
        {
            Nums(All, x, y);
            Shape.Append(" @");
            Count++;
            SumX += x;
            SumY += y;
        }
    }

    // Extended data (application data on the entity, such as a dimension's
    // style overrides), as a digest of every application's records, so a
    // write that drops or changes them is seen.
    private static void Xdata(Utf8JsonWriter w, Entity e)
    {
        var b = new StringBuilder();
        var any = false;
        foreach (var (app, data) in e.ExtendedData.OrderBy(x => x.Key.Name, StringComparer.Ordinal))
        {
            any = true;
            b.Append("app ").Append(app.Name).Append('\n');
            foreach (var r in data.Records)
            {
                b.Append((int)r.Code).Append(' ');
                switch (r.RawValue)
                {
                    case double d: Nums(b, d); break;
                    case XYZ p: Nums(b, p.X, p.Y, p.Z); break;
                    case byte[] bytes: b.Append(Convert.ToHexString(bytes)); break;
                    case IFormattable f: b.Append(f.ToString(null, CultureInfo.InvariantCulture)); break;
                    case { } o: b.Append(o.ToString()); break;
                }
                b.Append('\n');
            }
        }
        if (any) w.WriteString("xd", Digest(b.ToString()));
    }

    // What an image record carries itself, and what `move` changes.
    private static readonly HashSet<string> ImagePlaced = new(StringComparer.Ordinal)
    {
        "InsertPoint", "UVector", "VVector", "Size", "Definition",
    };

    private static void Nums(StringBuilder b, params double[] values)
    {
        foreach (var v in values) b.Append(' ').Append(v.ToString("R", CultureInfo.InvariantCulture));
    }

    private static string Digest(string text) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)))[..16];

    private static void Text(Utf8JsonWriter w, TextEntity t)
    {
        w.WriteString("raw", t.Value ?? "");
        Json.Point(w, "at", t.InsertPoint);
        if (t.HorizontalAlignment != TextHorizontalAlignment.Left || t.VerticalAlignment != TextVerticalAlignmentType.Baseline)
        {
            Json.Point(w, "align", t.AlignmentPoint);
            w.WriteNumber("halign", (int)t.HorizontalAlignment);
            w.WriteNumber("valign", (int)t.VerticalAlignment);
        }
        Json.Num(w, "height", t.Height);
        Json.Num(w, "rot", t.Rotation);
        w.WriteString("style", t.Style?.Name ?? "");
        if (t.WidthFactor != 1 && double.IsFinite(t.WidthFactor)) w.WriteNumber("wf", t.WidthFactor);
        if (t.Mirror.HasFlag(TextMirrorFlag.Backward)) w.WriteBoolean("backwards", true);
        if (t.Mirror.HasFlag(TextMirrorFlag.UpsideDown)) w.WriteBoolean("upside", true);
        Normal(w, t.Normal);
    }

    private static void Corners(Utf8JsonWriter w, XYZ a, XYZ b, XYZ c, XYZ d)
    {
        w.WriteStartArray("pts");
        Json.PointValue(w, a);
        Json.PointValue(w, b);
        Json.PointValue(w, c);
        Json.PointValue(w, d);
        w.WriteEndArray();
    }
}
