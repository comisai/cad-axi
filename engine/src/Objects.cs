using System.Collections;
using System.Diagnostics.CodeAnalysis;
using System.Globalization;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using ACadSharp;
using ACadSharp.Entities;
using ACadSharp.Objects;
using ACadSharp.Tables;
using CSMath;

namespace CadAxi.Engine;

// The content of the non-graphical objects the writer is checked to carry:
// visual styles, xrecords, image definitions and their reactors, the raster
// variables and the draw-order tables. One record per object, found from the
// root dictionary and from the extension dictionary of every table entry,
// entity and object, with its handle, its owner's handle and a digest of
// everything it holds, so the verify step sees a write that changes or drops
// one. A draw-order table lists its pairs instead, because deleting an entity
// takes its pair away. Objects of a type the library does not read, kept with
// the bytes they were read with, are listed too, with a digest of the bytes.
internal static class Objects
{
    // DXF names of the object types whose content is read.
    public static readonly HashSet<string> Read = new(StringComparer.Ordinal)
    {
        "XRECORD", "VISUALSTYLE", "IMAGEDEF", "IMAGEDEF_REACTOR", "RASTERVARIABLES", "SORTENTSTABLE",
    };

    public static void Write(Records rec, CadDocument doc)
    {
        var seen = new HashSet<ulong>();
        var queue = new Queue<NonGraphicalObject>();
        void Enqueue(CadObject? o)
        {
            if (o is null) return;
            if (o.XDictionary is { } x && seen.Add(x.Handle)) queue.Enqueue(x);
            foreach (var r in o.Reactors)
                if (r is NonGraphicalObject n && seen.Add(n.Handle)) queue.Enqueue(n);
        }

        if (doc.RootDictionary is { } root && seen.Add(root.Handle)) queue.Enqueue(root);
        foreach (var table in new IEnumerable<TableEntry>[]
                 {
                     doc.AppIds, doc.BlockRecords, doc.DimensionStyles, doc.Layers, doc.LineTypes,
                     doc.TextStyles, doc.UCSs, doc.Views, doc.VPorts,
                 })
            foreach (var entry in table) Enqueue(entry);
        foreach (var block in doc.BlockRecords)
        {
            Enqueue(block.BlockEntity);
            foreach (var e in block.Entities)
            {
                Enqueue(e);
                if (e is Insert i)
                    foreach (var a in i.Attributes) Enqueue(a);
            }
        }

        var written = 0;
        while (queue.Count > 0)
        {
            var o = queue.Dequeue();
            if (o is CadDictionary d)
                foreach (var child in d)
                    if (child is not null && seen.Add(child.Handle)) queue.Enqueue(child);
            Enqueue(o);
            var name = o.ObjectName ?? "";
            if (!Read.Contains(name) || o.GetType().Name.StartsWith("Unknown", StringComparison.Ordinal)) continue;
            if (++written > Reader.MaxEntities) throw new EngineError("too_large");
            rec.Write("content", w =>
            {
                w.WriteString("h", o.Handle.ToString("X"));
                w.WriteString("name", name);
                w.WriteString("owner", o.Owner is { } owner ? owner.Handle.ToString("X") : "");
                // The entity or table entry it hangs on, through dictionaries;
                // empty when it hangs on the root dictionary.
                w.WriteString("top", Top(o));
                if (Under(o) is { } under) w.WriteString("under", under);
                if (o is SortEntitiesTable sorts)
                {
                    w.WriteStartArray("pairs");
                    foreach (var s in sorts)
                    {
                        w.WriteStartArray();
                        w.WriteStringValue(s.Entity?.Handle.ToString("X") ?? "");
                        w.WriteStringValue(s.SortHandle.ToString("X"));
                        w.WriteEndArray();
                    }
                    w.WriteEndArray();
                }
                else w.WriteString("sig", Digest(o, typeof(NonGraphicalObject)));
            });
        }

        // Objects of a type the library does not read, kept as they were read
        // from a DWG file, wherever they hang: in a dictionary or, like a sun,
        // on a viewport. The digest is of their bytes, so a copy that changes
        // or drops one is seen; `miss` counts the handles they refer to that
        // the document does not hold, so a copy that loses what they point at
        // is seen too.
        foreach (var u in doc.GetCadObjects<UnknownNonGraphicalObject>().OrderBy(u => u.Handle))
        {
            if (u.RawData is not { } raw) continue;
            if (++written > Reader.MaxEntities) throw new EngineError("too_large");
            var miss = raw.Handles.Count(h => h != 0 && !doc.TryGetCadObject(h, out CadObject? _));
            rec.Write("content", w =>
            {
                w.WriteString("h", u.Handle.ToString("X"));
                w.WriteString("name", u.ObjectName);
                w.WriteString("owner", raw.OwnerHandle.ToString("X"));
                w.WriteString("top", Top(doc, u, raw.OwnerHandle));
                w.WriteBoolean("raw", true);
                w.WriteString("sig", Convert.ToHexStringLower(SHA256.HashData(raw.GetData()))[..16]);
                if (miss > 0) w.WriteNumber("miss", miss);
            });
        }
    }

    // The entity or table entry an object kept as read hangs on, found from
    // the owner its data names; empty when that is the root dictionary.
    private static string Top(CadDocument doc, NonGraphicalObject o, ulong owner)
    {
        IHandledCadObject? at = o.Owner ?? (doc.TryGetCadObject(owner, out CadObject? found) ? found : null);
        for (var i = 0; i < 64 && at is NonGraphicalObject n; i++)
            at = n.Owner ?? (n is UnknownNonGraphicalObject { RawData: { } r }
                && doc.TryGetCadObject(r.OwnerHandle, out CadObject? up) ? up : null);
        return at is null or NonGraphicalObject ? "" : at.Handle.ToString("X");
    }

    private static string Top(NonGraphicalObject o)
    {
        IHandledCadObject? at = o.Owner;
        for (var i = 0; i < 64 && at is NonGraphicalObject n; i++) at = n.Owner;
        return at is null or NonGraphicalObject ? "" : at.Handle.ToString("X");
    }

    // The type of the nearest object above it that is not a dictionary, if
    // any: the view style or material an xrecord hangs on.
    private static string? Under(NonGraphicalObject o)
    {
        IHandledCadObject? at = o.Owner;
        for (var i = 0; i < 64 && at is CadDictionary d; i++) at = d.Owner;
        return at is NonGraphicalObject n ? n.ObjectName : null;
    }

    // Properties every object has, or that point back at an owner or a
    // document: the record carries handle and owner itself.
    private static readonly HashSet<string> Skipped = new(StringComparer.Ordinal)
    {
        "Document", "Handle", "Owner", "Reactors", "XDictionary", "ObjectName", "ObjectType",
        "SubclassMarker", "HasDynamicSubclass", "BlockOwner", "Name",
    };

    /// <summary>
    /// A digest of every public property an object declares below <paramref name="stop"/>,
    /// with references to other objects as their handles. Used for the object
    /// types above and for the content of an image.
    /// </summary>
    [UnconditionalSuppressMessage("Trimming", "IL2075", Justification = "ACadSharp is rooted whole (TrimmerRootAssembly).")]
    [UnconditionalSuppressMessage("Trimming", "IL2072", Justification = "ACadSharp is rooted whole (TrimmerRootAssembly).")]
    public static string Digest(object o, Type stop, IReadOnlySet<string>? skip = null)
    {
        var b = new StringBuilder();
        if (o is NonGraphicalObject n) b.Append("name ").Append(n.Name ?? "").Append('\n');
        if (o is CadObject c) ExtendedData(b, c);
        for (var t = o.GetType(); t is not null && t != stop && t != typeof(object); t = t.BaseType)
            foreach (var p in t.GetProperties(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
                         .OrderBy(p => p.Name, StringComparer.Ordinal))
            {
                if (Skipped.Contains(p.Name) || skip?.Contains(p.Name) == true) continue;
                if (p.GetIndexParameters().Length > 0 || p.GetMethod is null) continue;
                b.Append(p.Name).Append(' ');
                Value(b, Get(p, o), 0);
                b.Append('\n');
            }
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(b.ToString())))[..16];
    }

    private static object? Get(PropertyInfo p, object o)
    {
        try { return p.GetValue(o); }
        catch (TargetInvocationException) { return "!"; }
    }

    private static void ExtendedData(StringBuilder b, CadObject o)
    {
        foreach (var (app, data) in o.ExtendedData.OrderBy(x => x.Key.Name, StringComparer.Ordinal))
        {
            b.Append("xd ").Append(app.Name).Append('\n');
            foreach (var r in data.Records)
            {
                b.Append((int)r.Code).Append(' ');
                Value(b, r.RawValue, 0);
                b.Append('\n');
            }
        }
    }

    [UnconditionalSuppressMessage("Trimming", "IL2075", Justification = "ACadSharp is rooted whole (TrimmerRootAssembly).")]
    private static void Value(StringBuilder b, object? v, int depth)
    {
        switch (v)
        {
            case null: b.Append('-'); return;
            case string s: b.Append('"').Append(s.Replace("\\", "\\\\").Replace("\"", "\\\"")).Append('"'); return;
            case double d: b.Append(d.ToString("R", CultureInfo.InvariantCulture)); return;
            case float f: b.Append(f.ToString("R", CultureInfo.InvariantCulture)); return;
            case bool x: b.Append(x ? '1' : '0'); return;
            case Enum e: b.Append(Convert.ToInt64(e, CultureInfo.InvariantCulture)); return;
            case IFormattable f when v.GetType().IsPrimitive: b.Append(f.ToString(null, CultureInfo.InvariantCulture)); return;
            case DateTime t: b.Append(t.Ticks); return;
            case TimeSpan t: b.Append(t.Ticks); return;
            case XYZ p: b.Append(p.X.ToString("R", CultureInfo.InvariantCulture)).Append(',').Append(p.Y.ToString("R", CultureInfo.InvariantCulture)).Append(',').Append(p.Z.ToString("R", CultureInfo.InvariantCulture)); return;
            case XY p: b.Append(p.X.ToString("R", CultureInfo.InvariantCulture)).Append(',').Append(p.Y.ToString("R", CultureInfo.InvariantCulture)); return;
            case Color c: b.Append(c.IsTrueColor ? $"t{c.TrueColor}" : $"i{c.Index}"); return;
            case byte[] bytes: b.Append(Convert.ToHexString(bytes)); return;
            case CadObject o: b.Append('#').Append(o.Handle.ToString("X")); return;
        }
        if (depth > 4) { b.Append('…'); return; }
        if (v is IEnumerable list)
        {
            b.Append('[');
            foreach (var item in list) { Value(b, item, depth + 1); b.Append(';'); }
            b.Append(']');
            return;
        }
        b.Append('{');
        foreach (var p in v.GetType().GetProperties(BindingFlags.Public | BindingFlags.Instance)
                     .OrderBy(p => p.Name, StringComparer.Ordinal))
        {
            if (p.GetIndexParameters().Length > 0 || p.GetMethod is null) continue;
            b.Append(p.Name).Append('=');
            Value(b, Get(p, v), depth + 1);
            b.Append(';');
        }
        b.Append('}');
    }
}
