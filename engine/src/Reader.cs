using System.Buffers.Binary;
using System.Diagnostics;
using System.Text;
using ACadSharp;
using ACadSharp.Blocks;
using ACadSharp.Entities;
using ACadSharp.IO;
using ACadSharp.Objects;
using ACadSharp.Tables;

namespace CadAxi.Engine;

// The read verb. Records, in order: header; linetypes, styles, layers and
// blocks with their entity counts; external references and images as
// metadata; with --entities, one record per entity, or with --unit-evidence,
// just the dimensions, viewports and references in layouts; then entity kinds, the
// class census, non-graphical objects, and an end record with counts.
internal static class Reader
{
    public const long MaxEntities = 2_000_000;

    // What the reader said about the file, kept apart from the counts: the
    // first distinct messages, cut short. Notes may hold names from the file;
    // the front end puts them through its text-safety layer.
    public const int MaxNotes = 40;
    public const int MaxNoteLength = 200;

    public sealed class Notes
    {
        public readonly List<(string Level, string Text, int Count)> List = [];
        public int More;

        // Objects of a type the library does not know, by DXF name. They are
        // in no dictionary the engine can walk (a sun hangs on a viewport),
        // so the reader's own message is what counts them.
        public readonly Dictionary<string, long> Unlisted = new(StringComparer.Ordinal);

        private static readonly System.Text.RegularExpressions.Regex UnlistedObject = new(
            "^Unlisted object with DXF name (\\S+) has been read as an UnknownNonGraphicalObject$");

        public void CountUnlisted(string text)
        {
            if (UnlistedObject.Match(text) is { Success: true } m)
                Unlisted[m.Groups[1].Value] = Unlisted.GetValueOrDefault(m.Groups[1].Value) + 1;
        }

        private static readonly char[] Separators = ['/', '\\'];

        // A path in a message keeps only its last name: no folder leaves the
        // engine. Everything between the first and last separator goes, so a
        // folder with spaces in its name goes too.
        private static string WithoutFolders(string text)
        {
            var first = text.IndexOfAny(Separators);
            if (first < 0) return text;
            var start = text.LastIndexOf(' ', first) + 1;
            return text[..start] + text[(text.LastIndexOfAny(Separators) + 1)..];
        }

        public void Add(string level, string text)
        {
            text = WithoutFolders(text);
            var cut = text.Length > MaxNoteLength ? text[..MaxNoteLength] : text;
            var i = List.FindIndex(n => n.Level == level && n.Text == cut);
            if (i >= 0) List[i] = (level, cut, List[i].Count + 1);
            else if (List.Count < MaxNotes) List.Add((level, cut, 1));
            else More++;
        }
    }

    public static CadDocument Open(
        Options o, out string kind, out bool codepageAssumed, out int errors, out int warnings, Notes? notes = null)
    {
        if (o.File is null) throw new EngineError("usage");
        var info = new FileInfo(o.File);
        if (!info.Exists) throw new EngineError("not_found");
        if (info.Length > o.MaxBytes) throw new EngineError("too_large");
        var (k, code) = Sniff(o.File);
        if (k is null) throw new EngineError("not_cad");
        // R13 and older DWG are not read (design §4.2).
        if (k == "dwg" && string.CompareOrdinal(code, "AC1014") < 0) throw new EngineError("unsupported");
        kind = k;

        var e = 0;
        var w = 0;
        var exhausted = false;
        void Note(object? sender, NotificationEventArgs n)
        {
            // Out of memory is never a note: the read stops.
            if (Memory.Exhausted(n.Exception))
            {
                exhausted = true;
                throw new EngineError(Memory.Code);
            }
            if (n.NotificationType == NotificationType.Error) { e++; notes?.Add("error", n.Message ?? ""); }
            else if (n.NotificationType == NotificationType.Warning)
            {
                w++;
                notes?.Add("warning", n.Message ?? "");
                notes?.CountUnlisted(n.Message ?? "");
            }
        }

        CadDocument doc;
        try
        {
            if (k == "dwg")
            {
                doc = LegacyEncoding.ReadDwg(o.File, Note);
                codepageAssumed = string.IsNullOrEmpty(doc.Header.CodePage);
            }
            else doc = LegacyEncoding.ReadDxf(o.File, Note, out codepageAssumed);
        }
        catch (Exception x) when (exhausted || Memory.Exhausted(x)) { throw new EngineError(Memory.Code); }
        catch (EngineError) { throw; }
        catch (Exception x) when (x.GetType().Name == "CadNotSupportedException") { throw new EngineError("unsupported"); }
        catch (Exception x) { throw new EngineError("damaged", x.GetType().Name); }
        // The library may have read on past it.
        if (exhausted) throw new EngineError(Memory.Code);
        errors = e;
        warnings = w;
        return doc;
    }

    public static int Run(Records rec, Options o)
    {
        var clock = Stopwatch.StartNew();
        var notes = new Notes();
        var doc = Open(o, out var kind, out var codepageAssumed, out var errors, out var warnings, notes);
        Census census;
        // A model that cannot be walked is a damaged file, not an engine fault.
        try { census = Emit(rec, doc, kind, codepageAssumed, o.File!, o.Entities, o.UnitEvidence, notes.Unlisted); }
        catch (EngineError) { throw; }
        catch (Exception x) when (Memory.Exhausted(x)) { throw new EngineError(Memory.Code); }
        catch (Exception x) { throw new EngineError("damaged", x.GetType().Name); }
        foreach (var (level, text, count) in notes.List)
            rec.Write("note", w =>
            {
                w.WriteString("level", level);
                w.WriteString("text", text);
                w.WriteNumber("count", count);
            });
        Finish(rec, census, errors, warnings, clock, notes.More);
        return 0;
    }

    public sealed class Census
    {
        public long Entities;
        public long Unknown;
        public long Proxies;
        public long UnknownObjects;
    }

    private static Census Emit(
        Records rec, CadDocument doc, string kind, bool codepageAssumed, string file, bool entities, bool unitEvidence,
        IReadOnlyDictionary<string, long> unlisted)
    {
        // First pass: counts by layer and by block, and the kinds.
        var byLayer = new Dictionary<string, long>(StringComparer.Ordinal);
        var kinds = new SortedDictionary<string, long>(StringComparer.Ordinal);
        var unknownByClass = new Dictionary<string, long>(StringComparer.Ordinal);
        var census = new Census();
        foreach (var block in doc.BlockRecords)
        {
            foreach (var e in block.Entities)
            {
                census.Entities++;
                if (census.Entities > MaxEntities) throw new EngineError("too_large");
                var layer = e.Layer?.Name ?? "";
                byLayer[layer] = byLayer.GetValueOrDefault(layer) + 1;
                var name = KindOf(e);
                kinds[name] = kinds.GetValueOrDefault(name) + 1;
                if (e is UnknownEntity)
                {
                    census.Unknown++;
                    unknownByClass[name] = unknownByClass.GetValueOrDefault(name) + 1;
                }
                if (e is ProxyEntity) census.Proxies++;
            }
        }

        var h = doc.Header;
        rec.Write("header", w =>
        {
            w.WriteString("format", kind);
            w.WriteString("version", h.VersionString);
            w.WriteString("codepage", h.CodePage ?? "");
            if (codepageAssumed) w.WriteBoolean("codepage_assumed", true);
            w.WriteNumber("insunits", (int)h.InsUnits);
            w.WriteNumber("measurement", (int)h.MeasurementUnits);
            Json.Point(w, "extmin", h.ModelSpaceExtMin, lenient: true);
            Json.Point(w, "extmax", h.ModelSpaceExtMax, lenient: true);
            w.WriteNumber("ltscale", Json.Safe(h.LineTypeScale));
            // 1 colour-dependent plot styles, 0 named.
            w.WriteNumber("pstylemode", (int)h.PlotStyleMode);
            w.WriteStartArray("layouts");
            foreach (var l in doc.Layouts.OrderBy(l => l.TabOrder))
            {
                w.WriteStartObject();
                w.WriteString("name", l.Name);
                w.WriteString("block", l.AssociatedBlock?.Name ?? "");
                w.WriteNumber("tab", l.TabOrder);
                // How the layout plots: the plot style table it names, by
                // file name only, whether it plots with it, and its paper units.
                if (StyleSheetName(l.StyleSheet) is { } styles) w.WriteString("styles", styles);
                w.WriteBoolean("plot_styles", l.Flags.HasFlag(PlotFlags.PlotPlotStyles));
                w.WriteNumber("paper_units", (int)l.PaperUnits);
                // The plot scale: paper units per drawing unit is the
                // numerator over the denominator.
                if (double.IsFinite(l.NumeratorScale) && double.IsFinite(l.DenominatorScale))
                {
                    w.WriteNumber("scale_num", l.NumeratorScale);
                    w.WriteNumber("scale_den", l.DenominatorScale);
                }
                // Paper size and unprintable margins in millimetres, and the
                // plot's rotation in quarter turns.
                if (double.IsFinite(l.PaperWidth) && double.IsFinite(l.PaperHeight))
                {
                    w.WriteNumber("paper_w", l.PaperWidth);
                    w.WriteNumber("paper_h", l.PaperHeight);
                }
                w.WriteNumber("rotation", (int)l.PaperRotation);
                w.WriteNumber("plot_type", (int)l.PlotType);
                // Whether objects plot with their lineweights.
                w.WriteBoolean("plot_lw", l.Flags.HasFlag(PlotFlags.PrintLineweights));
                // Linetypes in viewports scaled to paper space (PSLTSCALE).
                w.WriteBoolean("psltscale", l.LayoutFlags.HasFlag(LayoutFlags.PaperSpaceLinetypeScaling));
                w.WriteEndObject();
            }
            w.WriteEndArray();
        });

        foreach (var lt in doc.LineTypes)
        {
            rec.Write("linetype", w =>
            {
                w.WriteString("name", lt.Name);
                w.WriteString("description", lt.Description ?? "");
                w.WriteStartArray("pattern");
                foreach (var s in lt.Segments) w.WriteNumberValue(Json.Safe(s.Length));
                w.WriteEndArray();
                w.WriteBoolean("complex", lt.IsComplex);
            });
        }

        foreach (var s in doc.TextStyles)
        {
            rec.Write("style", w =>
            {
                var font = s.Filename ?? "";
                w.WriteString("name", s.Name);
                w.WriteString("font", font);
                w.WriteString("bigfont", s.BigFontFilename ?? "");
                w.WriteString("kind", FontKind(s));
                w.WriteBoolean("backwards", s.MirrorFlag.HasFlag(TextMirrorFlag.Backward));
                w.WriteBoolean("upside", s.MirrorFlag.HasFlag(TextMirrorFlag.UpsideDown));
                w.WriteNumber("height", Json.Safe(s.Height));
                w.WriteNumber("width", Json.Safe(s.Width));
            });
        }

        foreach (var layer in doc.Layers)
        {
            rec.Write("layer", w =>
            {
                w.WriteString("name", layer.Name);
                w.WriteBoolean("on", layer.IsOn);
                w.WriteBoolean("frozen", layer.Flags.HasFlag(LayerFlags.Frozen));
                w.WriteBoolean("locked", layer.Flags.HasFlag(LayerFlags.Locked));
                w.WriteBoolean("plot", layer.PlotFlag);
                w.WriteNumber("lw", (short)layer.LineWeight);
                if (LayerTransparency(layer) is > 0 and var tr) w.WriteNumber("tr", tr);
                if (PlotStyleNames(doc).GetValueOrDefault(layer.PlotStyleName) is { } style)
                    w.WriteString("pstyle", style);
                Json.Color(w, layer.Color);
                w.WriteString("linetype", layer.LineType?.Name ?? "");
                w.WriteNumber("entities", byLayer.GetValueOrDefault(layer.Name));
            });
        }

        var hostFolder = Path.GetDirectoryName(Path.GetFullPath(file))!;
        foreach (var b in doc.BlockRecords)
        {
            rec.Write("block", w =>
            {
                var flags = b.Flags;
                w.WriteString("name", b.Name);
                Json.Point(w, "base", b.BlockEntity?.BasePoint ?? CSMath.XYZ.Zero);
                w.WriteBoolean("layout", IsLayoutBlock(b));
                w.WriteBoolean("anonymous", b.IsAnonymous);
                var external = IsExternal(b);
                w.WriteBoolean("external", external);
                w.WriteBoolean("overlay", flags.HasFlag(BlockTypeFlags.XRefOverlay));
                w.WriteBoolean("dependent", flags.HasFlag(BlockTypeFlags.XRefDependent));
                var savedPath = b.BlockEntity?.XRefPath;
                w.WriteBoolean("path_present", !string.IsNullOrEmpty(savedPath));
                // The protocol carries only the filename and a host-relative folder.
                if (external && ReferenceLocation(savedPath, hostFolder) is { } reference)
                {
                    w.WriteString("xref_file", reference.File);
                    if (reference.Folder is not null) w.WriteString("xref_folder", reference.Folder);
                }
                w.WriteNumber("units", (int)b.Units);
                w.WriteStartArray("attributes");
                foreach (var a in b.AttributeDefinitions) w.WriteStringValue(a.Tag);
                w.WriteEndArray();
                w.WriteNumber("entities", b.Entities.Count);
            });
        }

        foreach (var image in doc.ImageDefinitions)
        {
            rec.Write("external", w =>
            {
                w.WriteString("kind", "image");
                w.WriteString("name", image.Name ?? "");
                w.WriteBoolean("path_present", !string.IsNullOrEmpty(image.FileName));
            });
        }
        foreach (var pdf in doc.PdfDefinitions)
        {
            rec.Write("external", w =>
            {
                w.WriteString("kind", "pdf");
                w.WriteString("name", pdf.Name ?? "");
                w.WriteBoolean("path_present", !string.IsNullOrEmpty(pdf.File));
            });
        }

        if (entities || unitEvidence)
        {
            foreach (var block in doc.BlockRecords)
            {
                if (!entities && !IsLayoutBlock(block)) continue;
                foreach (var e in block.Entities)
                    if (entities || e is Dimension or Viewport ||
                        (e is Insert i && i.Block is { } reference && IsExternal(reference)))
                        Entities.Write(rec, e, block.Name, unitEvidenceOnly: !entities);
            }
        }
        if (entities) Objects.Write(rec, doc);

        foreach (var (name, count) in kinds)
            rec.Write("kind", w => { w.WriteString("name", name); w.WriteNumber("count", count); });

        // Objects the library does not read but kept as they were read from a
        // DWG file, by class: a DWG copy of the same version carries them.
        var rawByClass = new Dictionary<string, long>(StringComparer.Ordinal);
        foreach (var u in doc.GetCadObjects<UnknownNonGraphicalObject>())
            if (u.RawData is not null)
                rawByClass[u.ObjectName] = rawByClass.GetValueOrDefault(u.ObjectName) + 1;
        // The objects of each class the document holds. The count a file
        // states can include objects since erased; the library counts the
        // objects it writes the same way as this.
        var liveByClass = new Dictionary<string, long>(StringComparer.Ordinal);
        foreach (var o in doc.GetCadObjects<CadObject>())
            if (o.ObjectName is { } n)
                liveByClass[n] = liveByClass.GetValueOrDefault(n) + 1;
        foreach (var c in doc.Classes)
        {
            rec.Write("class", w =>
            {
                w.WriteString("name", c.DxfName ?? "");
                w.WriteString("cpp", c.CppClassName ?? "");
                w.WriteString("app", c.ApplicationName ?? "");
                w.WriteNumber("instances", c.InstanceCount);
                w.WriteNumber("live", liveByClass.GetValueOrDefault(c.DxfName ?? ""));
                w.WriteBoolean("entity", c.IsAnEntity);
                // Unknown entities of this class, or objects of it the library does not know.
                w.WriteNumber("unknown", unknownByClass.GetValueOrDefault(c.DxfName ?? "")
                    + unlisted.GetValueOrDefault(c.DxfName ?? ""));
                if (rawByClass.GetValueOrDefault(c.DxfName ?? "") is > 0 and var raw) w.WriteNumber("raw", raw);
            });
        }

        var objects = new SortedDictionary<string, (long Count, bool Unknown, long Defaults, long Raw)>(StringComparer.Ordinal);
        var seen = new HashSet<ulong>();
        if (kind != "dxf" || !HasSynthesizedDxfRoot(doc, file))
            Walk(doc.RootDictionary, objects, seen, 0);
        foreach (var (name, (count, unknown, defaults, raw)) in objects)
        {
            if (unknown) census.UnknownObjects += count;
            rec.Write("object", w =>
            {
                w.WriteString("name", name);
                w.WriteNumber("count", count);
                w.WriteBoolean("unknown", unknown);
                if (defaults > 0) w.WriteNumber("defaults", defaults);
                // Unknown ones kept as read, which a DWG copy of the same version carries.
                if (raw > 0) w.WriteNumber("raw", raw);
            });
        }
        return census;
    }

    // ACadSharp creates a named ROOT with default dictionaries when it could
    // not read a root from DXF. Only treat it as synthetic when the text DXF
    // actually omits OBJECTS, since a malformed section can also trigger it.
    public static bool HasSynthesizedDxfRoot(CadDocument doc, string file)
    {
        if (doc.RootDictionary?.Name != CadDictionary.Root || DxfReader.IsBinary(file)) return false;

        using var reader = File.OpenText(file);
        while (reader.ReadLine() is { } group && reader.ReadLine() is { } value)
        {
            if (!int.TryParse(group, out var code)) return false;
            if (code != 0) continue;
            if (value.Trim() == "EOF") return true;
            if (value.Trim() != "SECTION") continue;
            if (!int.TryParse(reader.ReadLine(), out var sectionCode) || sectionCode != 2 ||
                reader.ReadLine()?.Trim() is not { } section)
                return false;
            if (section == "OBJECTS") return false;
        }
        return false;
    }

    private static bool IsExternal(BlockRecord block) =>
        (block.Flags & (BlockTypeFlags.XRef | BlockTypeFlags.XRefOverlay)) != 0;

    // A layer's transparency in percent, kept in its AcCmTransparency
    // extended data; 0 when it has none.
    private static int LayerTransparency(Layer layer)
    {
        foreach (var (app, data) in layer.ExtendedData)
            if (app.Name == "AcCmTransparency")
                foreach (var r in data.Records)
                    if (r.RawValue is int v)
                    {
                        var t = Transparency.FromAlphaValue(v);
                        return t.IsByLayer || t.IsByBlock ? 0 : t.Value;
                    }
        return 0;
    }

    private static CadDocument? namesOf;
    private static Dictionary<ulong, string> names = [];

    // Named plot styles by the handle of their placeholder, from the
    // ACAD_PLOTSTYLENAME dictionary.
    public static Dictionary<ulong, string> PlotStyleNames(CadDocument doc)
    {
        if (ReferenceEquals(namesOf, doc)) return names;
        names = [];
        namesOf = doc;
        if (doc.RootDictionary is { } root
            && root.TryGetEntry(CadDictionary.AcadPlotStyleName, out CadDictionary? styles) && styles is not null)
            foreach (var name in styles.EntryNames)
                if (styles.TryGetEntry(name, out NonGraphicalObject? entry) && entry is not null)
                    names[entry.Handle] = name;
        return names;
    }

    // The file name of a plot style table, without the folder it was saved
    // from: the protocol carries no paths from the file.
    private static string? StyleSheetName(string? saved)
    {
        if (string.IsNullOrWhiteSpace(saved)) return null;
        var name = saved.Trim().Split('/', '\\').Last();
        return name.Length == 0 ? null : name;
    }

    private static bool IsLayoutBlock(BlockRecord block) =>
        block.Layout is not null || block.Name.Equals(BlockRecord.ModelSpaceName, StringComparison.OrdinalIgnoreCase);

    // Compare paths lexically. The referenced drawing may be missing, and
    // reading its metadata must never open or resolve any referenced file.
    private static (string File, string? Folder)? ReferenceLocation(string? savedPath, string hostFolder)
    {
        if (string.IsNullOrWhiteSpace(savedPath) || savedPath.Contains('\0')) return null;
        var path = savedPath.Replace('\\', '/');
        var drive = path.Length >= 2 && char.IsAsciiLetter(path[0]) && path[1] == ':';
        if (drive) path = path[2..];
        var separator = path.LastIndexOf('/');
        var file = path[(separator + 1)..];
        if (file is "" or "." or ".." || file.Contains(':')) return null;
        if (path.StartsWith("//", StringComparison.Ordinal))
        {
            // A UNC root has a server and a share but no filename.
            var components = path.Split('/', StringSplitOptions.RemoveEmptyEntries);
            var extended = components is ["?", var marker, ..]
                && marker.Equals("UNC", StringComparison.OrdinalIgnoreCase);
            var rootParts = extended ? 4 : 2;
            return components.Length > rootParts ? (file, null) : null;
        }
        if (drive || savedPath.StartsWith('\\') || path.Contains(':')) return (file, null);

        if (path.StartsWith('/'))
        {
            var relative = Path.GetRelativePath(hostFolder, path);
            if (Path.IsPathRooted(relative) || relative is "." or ".."
                || relative.StartsWith("../", StringComparison.Ordinal)) return (file, null);
            return (file, Path.GetDirectoryName(relative) is { Length: > 0 } folder ? folder : ".");
        }

        // Windows relative folders use the same dot segments as POSIX.
        // Keep leading ".." because a reference can sit next to the host folder.
        var parts = new List<string>();
        foreach (var segment in path[..(separator + 1)].Split('/'))
        {
            if (segment is "" or ".") continue;
            if (segment == ".." && parts.Count > 0 && parts[^1] != "..") parts.RemoveAt(parts.Count - 1);
            else parts.Add(segment);
        }
        return (file, parts.Count == 0 ? "." : string.Join('/', parts));
    }

    public static void Finish(Records rec, Census census, int errors, int warnings, Stopwatch clock, int notesMore = 0)
    {
        var ms = clock.ElapsedMilliseconds;
        var peak = Process.GetCurrentProcess().PeakWorkingSet64;
        rec.Close("end", w =>
        {
            w.WriteNumber("entities", census.Entities);
            w.WriteNumber("unknown", census.Unknown);
            w.WriteNumber("proxies", census.Proxies);
            w.WriteNumber("unknown_objects", census.UnknownObjects);
            w.WriteNumber("errors", errors);
            w.WriteNumber("warnings", warnings);
            if (notesMore > 0) w.WriteNumber("notes_more", notesMore);
            w.WriteNumber("ms", ms);
            w.WriteNumber("peak_rss", peak);
        });
    }

    // Non-graphical objects by type, found from the root dictionary down.
    // Bounded in depth and by handle, so a cycle in a damaged file ends.
    private static void Walk(CadDictionary? dict, SortedDictionary<string, (long, bool, long, long)> into, HashSet<ulong> seen, int depth)
    {
        if (dict is null || depth > 32 || !seen.Add(dict.Handle)) return;
        foreach (var o in dict)
        {
            if (o is null) continue;
            var unknown = o.GetType().Name.StartsWith("Unknown", StringComparison.Ordinal);
            var name = o.ObjectName ?? o.GetType().Name;
            var (count, _, defaults, raw) = into.GetValueOrDefault(name);
            into[name] = (count + 1, unknown, defaults + (IsDefault(o, depth) ? 1 : 0),
                raw + (o is UnknownNonGraphicalObject { RawData: not null } ? 1 : 0));
            if (o is CadDictionary child) Walk(child, into, seen, depth + 1);
            else if (o.XDictionary is { } x) Walk(x, into, seen, depth + 1);
        }
    }

    // The objects every drawing carries and a CAD program makes again when a
    // file lacks them: the three default materials, and AutoCAD's standard
    // dictionaries of the root. What those dictionaries hold is counted on
    // its own. The DXF writer leaves out empty dictionaries and the material
    // dictionary, so a DXF copy is judged by the other objects.
    private static readonly HashSet<string> DefaultMaterials = new(StringComparer.OrdinalIgnoreCase)
    {
        "Global", "ByLayer", "ByBlock",
    };

    private static readonly HashSet<string> StandardDictionaries = new(StringComparer.Ordinal)
    {
        CadDictionary.AcadColor, CadDictionary.AcadGroup, CadDictionary.AcadLayout, CadDictionary.AcadMaterial,
        CadDictionary.AcadSortEnts, CadDictionary.AcadMLeaderStyle, CadDictionary.AcadMLineStyle,
        CadDictionary.AcadTableStyle, CadDictionary.AcadPlotSettings, CadDictionary.AcadPlotStyleName,
        CadDictionary.VariableDictionary, CadDictionary.AcadScaleList, CadDictionary.AcadVisualStyle,
        CadDictionary.AcadImageDict, CadDictionary.AcadFieldList,
    };

    // The records AutoCAD hangs on every material, the defaults included.
    private static readonly HashSet<string> MaterialTiles = new(StringComparer.OrdinalIgnoreCase)
    {
        "BUMPTILE", "DIFFUSETILE", "OPACITYTILE", "REFLECTIONTILE", "REFRACTIONTILE", "SPECULARTILE",
    };

    private static bool IsDefault(NonGraphicalObject o, int depth) => o switch
    {
        Material m => DefaultMaterials.Contains(m.Name ?? "")
            && (m.XDictionary is null || m.XDictionary.All(x => x is XRecord && MaterialTiles.Contains(x.Name ?? ""))),
        CadDictionary d => depth == 0 && StandardDictionaries.Contains(d.Name ?? "") && d.XDictionary is null,
        _ => false,
    };

    public static string KindOf(Entity e) => e switch
    {
        UnknownEntity u => u.DxfClass?.DxfName ?? "UNKNOWN",
        _ => e.ObjectName ?? e.GetType().Name,
    };

    private static string FontKind(TextStyle s)
    {
        var f = (s.Filename ?? "").ToLowerInvariant();
        if (s.IsShapeFile || f.EndsWith(".shx", StringComparison.Ordinal)) return "shx";
        if (f.EndsWith(".ttf", StringComparison.Ordinal) || f.EndsWith(".otf", StringComparison.Ordinal)
            || f.EndsWith(".ttc", StringComparison.Ordinal)) return "ttf";
        // A bare name with no extension is an SHX font, as AutoCAD reads it.
        if (f.Length > 0 && !f.Contains('.')) return "shx";
        return "unknown";
    }

    // Which format a file is, by its first bytes. A DWG starts with its
    // version code; a DXF is text whose first group is a comment or a
    // section, or the binary DXF sentinel.
    public static (string? Kind, string? Code) Sniff(string path)
    {
        Span<byte> head = stackalloc byte[512];
        int n;
        using (var f = File.OpenRead(path)) n = f.Read(head);
        var bytes = head[..n];
        if (n >= 6 && bytes[0] == (byte)'A' && bytes[1] == (byte)'C'
            && char.IsAsciiDigit((char)bytes[2]) && char.IsAsciiDigit((char)bytes[3])
            && char.IsAsciiDigit((char)bytes[4]) && char.IsAsciiDigit((char)bytes[5]))
        {
            var version = Encoding.ASCII.GetString(bytes[..6]);
            // ODA DWG specification sections 4.1 and 5.1: R2004+ security flags.
            // R14/R2000 use a different header at this offset.
            if (version is "AC1018" or "AC1021" or "AC1024" or "AC1027" or "AC1032"
                && n >= 0x1c && bytes[6..11].IndexOfAnyExcept((byte)0) < 0
                && (BinaryPrimitives.ReadUInt32LittleEndian(bytes[0x18..]) & 3) != 0)
                throw new EngineError("encrypted");
            return ("dwg", version);
        }
        var text = Encoding.ASCII.GetString(bytes);
        if (text.StartsWith("AutoCAD Binary DXF", StringComparison.Ordinal)) return ("dxf", null);
        var lines = text.TrimStart('﻿').Split('\n', 6);
        if (lines.Length >= 2)
        {
            var group = lines[0].Trim();
            var value = lines[1].Trim();
            if ((group == "0" && value == "SECTION") || group == "999") return ("dxf", null);
        }
        return (null, null);
    }
}
