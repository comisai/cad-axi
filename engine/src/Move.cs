using ACadSharp.Entities;
using CSMath;

namespace CadAxi.Engine;

// `move`: the positions of an entity shifted by a world offset, and nothing
// else. This is written out kind by kind because ACadSharp's own
// translation also shifts directions and lengths (spline tangents, hatch
// pattern lines and curved boundaries, viewport size), leaves a text's
// alignment point behind, and ignores a flipped normal.
internal static class Move
{
    public static void By(Entity e, XYZ by)
    {
        switch (e)
        {
            case Line l:
                l.StartPoint += by;
                l.EndPoint += by;
                break;
            case Arc a:
                a.Center += Ocs(a.Normal, by);
                break;
            case Circle c:
                c.Center += Ocs(c.Normal, by);
                break;
            case Ellipse el:
                el.Center += by;
                break;
            case Point pt:
                pt.Location += by;
                break;
            case LwPolyline p:
            {
                var d = Ocs(p.Normal, by);
                foreach (var v in p.Vertices) v.Location += new XY(d.X, d.Y);
                p.Elevation += d.Z;
                break;
            }
            case TextEntity t:
                Text(t, by);
                break;
            case MText m:
                m.InsertPoint += by;
                break;
            case Insert i:
                i.InsertPoint += Ocs(i.Normal, by);
                foreach (var attribute in i.Attributes) Text(attribute, by);
                break;
            case Solid s:
            {
                var d = Ocs(s.Normal, by);
                s.FirstCorner += d;
                s.SecondCorner += d;
                s.ThirdCorner += d;
                s.FourthCorner += d;
                break;
            }
            case Face3D f:
                f.FirstCorner += by;
                f.SecondCorner += by;
                f.ThirdCorner += by;
                f.FourthCorner += by;
                break;
            case Viewport vp:
                vp.Center += by;
                break;
            case Spline sp:
                for (var i = 0; i < sp.ControlPoints.Count; i++) sp.ControlPoints[i] += by;
                for (var i = 0; i < sp.FitPoints.Count; i++) sp.FitPoints[i] += by;
                break;
            case Hatch h:
                Hatch(h, by);
                break;
            case RasterImage image:
                // An image is placed by its corner in world coordinates; its
                // clip is in pixels, so it moves with the picture.
                image.InsertPoint += by;
                break;
            default:
                throw new EngineError("invalid_spec");
        }
    }

    private static void Text(TextEntity t, XYZ by)
    {
        var d = Ocs(t.Normal, by);
        t.InsertPoint += d;
        // The alignment point places every text that is not left and baseline.
        if (t.HorizontalAlignment != TextHorizontalAlignment.Left || t.VerticalAlignment != TextVerticalAlignmentType.Baseline)
            t.AlignmentPoint += d;
        if (t is AttributeBase { MText: { } m }) m.InsertPoint += by;
    }

    private static void Hatch(Hatch h, XYZ by)
    {
        var d = Ocs(h.Normal, by);
        var v = new XY(d.X, d.Y);
        foreach (var path in h.Paths)
            foreach (var edge in path.Edges)
                switch (edge)
                {
                    case ACadSharp.Entities.Hatch.BoundaryPath.Polyline pl:
                        // Z of a vertex is its bulge, not a height.
                        for (var i = 0; i < pl.Vertices.Count; i++) pl.Vertices[i] += new XYZ(d.X, d.Y, 0);
                        break;
                    case ACadSharp.Entities.Hatch.BoundaryPath.Line ln:
                        ln.Start += v;
                        ln.End += v;
                        break;
                    case ACadSharp.Entities.Hatch.BoundaryPath.Arc ar:
                        ar.Center += v;
                        break;
                    case ACadSharp.Entities.Hatch.BoundaryPath.Ellipse el:
                        el.Center += v;
                        break;
                    case ACadSharp.Entities.Hatch.BoundaryPath.Spline sp:
                        // Z of a control point is its weight.
                        for (var i = 0; i < sp.ControlPoints.Count; i++) sp.ControlPoints[i] += new XYZ(d.X, d.Y, 0);
                        for (var i = 0; i < sp.FitPoints.Count; i++) sp.FitPoints[i] += v;
                        break;
                    default:
                        throw new EngineError("invalid_spec");
                }
        foreach (var line in h.Pattern?.Lines ?? []) line.BasePoint += v;
        for (var i = 0; i < h.SeedPoints.Count; i++) h.SeedPoints[i] += v;
        h.Elevation += d.Z;
    }

    // A world offset in an entity's object coordinate system, by AutoCAD's
    // arbitrary axis rule.
    private static XYZ Ocs(XYZ n, XYZ by)
    {
        if (n.X == 0 && n.Y == 0 && n.Z == 1) return by;
        var z = Unit(n);
        const double limit = 1.0 / 64;
        var reference = Math.Abs(z.X) < limit && Math.Abs(z.Y) < limit ? new XYZ(0, 1, 0) : new XYZ(0, 0, 1);
        var x = Unit(Cross(reference, z));
        var y = Unit(Cross(z, x));
        return new XYZ(Dot(by, x), Dot(by, y), Dot(by, z));
    }

    private static XYZ Cross(XYZ a, XYZ b) =>
        new(a.Y * b.Z - a.Z * b.Y, a.Z * b.X - a.X * b.Z, a.X * b.Y - a.Y * b.X);

    private static double Dot(XYZ a, XYZ b) => a.X * b.X + a.Y * b.Y + a.Z * b.Z;

    private static XYZ Unit(XYZ a)
    {
        var length = Math.Sqrt(Dot(a, a));
        return length > 0 ? new XYZ(a.X / length, a.Y / length, a.Z / length) : new XYZ(0, 0, 1);
    }
}
