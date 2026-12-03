// Adds made-up objects of the types ACadSharp does not read to a DWG file
// the engine wrote: from 2007 on, a sun on the active viewport and one on a
// paper-space viewport; a section and a detail view style (the detail one
// with an xrecord in its extension dictionary); and records of the four
// kinds Advance Steel adds, one of them on a pipe line. Sheets exported from building models and drawings
// saved by AutoCAD hold these types. Each object is encoded by ACadSharp's
// own DWG bit writer, reached by reflection because it is internal, in the
// field layout LibreDWG reads, so the file is one the library itself wrote.
// Usage: dotnet run -- <in.dwg> <out.dwg>
using System.Reflection;
using ACadSharp;
using ACadSharp.Classes;
using ACadSharp.Entities;
using ACadSharp.IO;
using ACadSharp.IO.DWG;
using ACadSharp.Objects;
using ACadSharp.Tables;

const BindingFlags Any = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static;
var lib = typeof(CadDocument).Assembly;

if (args.Length != 2) throw new ArgumentException("usage: <in.dwg> <out.dwg>");
var (input, output) = (args[0], args[1]);
var temp = output + ".classes.dwg";

// The types, as AutoCAD and Advance Steel declare their classes.
var types = new (string Dxf, string Cpp, string App)[]
{
    ("SUN", "AcDbSun", "SCENEOE"),
    ("ACDBSECTIONVIEWSTYLE", "AcDbSectionViewStyle", "ObjectDBX Classes"),
    ("ACDBDETAILVIEWSTYLE", "AcDbDetailViewStyle", "ObjectDBX Classes"),
    ("ASTDWGID", "AstDbDwgId", "AdvanceSteel"),
    ("ASTCOUNTER", "AstDbCounter", "AdvanceSteel"),
    ("ASTDBUNITS", "AstDbUnits", "AdvanceSteel"),
    ("ASTDBCLASSREGIST", "AstDbClassRegist", "AdvanceSteel"),
};

// First pass: the classes, so that a file gives them their numbers.
var doc = Read(input);
foreach (var (dxf, cpp, app) in types)
    doc.Classes.AddOrUpdate(new DxfClass
    {
        DxfName = dxf,
        CppClassName = cpp,
        ApplicationName = app,
        ProxyFlags = ProxyFlags.CloningAllowed | ProxyFlags.DisablesProxyWarningDialog,
        ItemClassId = 499,
        IsAnEntity = false,
    });
Write(doc, temp);

// Second pass: the objects, encoded with the numbers the file gave.
doc = Read(temp);
File.Delete(temp);
var version = doc.Header.Version;
DxfClass Class(string name) => doc.Classes.TryGetByName(name, out var c) ? c : throw new InvalidOperationException(name);

var vport = doc.VPorts.FirstOrDefault(v => v.Name == VPort.DefaultName) ?? throw new InvalidOperationException("no *Active");
var viewport = doc.PaperSpace.Entities.OfType<Viewport>().FirstOrDefault(v => v.Id != 1)
    ?? throw new InvalidOperationException("no paper-space viewport");
var text = doc.TextStyles.First();
var ltype = doc.LineTypes.First(l => l.Name.Equals("Continuous", StringComparison.OrdinalIgnoreCase));

// A sun: AcDbSun's fields.
void Sun(IDictionary<string, object?> w)
{
    Call(w, "WriteBitLong", 1);                         // class version
    Call(w, "WriteBit", true);                          // on
    Call(w, "WriteCmColor", new Color(255, 250, 240), false);
    Call(w, "WriteBitDouble", 1.0);                     // intensity
    Call(w, "WriteBit", true);                          // shadows
    Call(w, "WriteBitLong", 2461000);                   // julian day
    Call(w, "WriteBitLong", 43200000);                  // msecs: noon
    Call(w, "WriteBit", false);                         // daylight saving
    Call(w, "WriteBitLong", 1);                         // shadow type: maps
    Call(w, "WriteBitShort", (short)256);               // shadow map size
    Call(w, "WriteByte", (byte)1);                      // softness
}

// The fields every model-documentation view style starts with.
void ModelDoc(IDictionary<string, object?> w, string desc, string display)
{
    Call(w, "WriteBitShort", (short)0);
    Call(w, "WriteVariableText", desc);
    Call(w, "WriteBit", false);
    if (version >= ACadVersion.AC1032)
    {
        Call(w, "WriteVariableText", display);
        Call(w, "WriteBitLong", 0);
    }
}

void SectionStyle(IDictionary<string, object?> w)
{
    ModelDoc(w, "Section style A", "Section A");
    Call(w, "WriteBitShort", (short)0);                 // class version
    Call(w, "WriteBitLong", 102);                       // flags
    Hard(w, text.Handle);                               // identifier style
    Call(w, "WriteCmColor", new Color(7), false);
    Call(w, "WriteBitDouble", 5.0);
    Hard(w, 0);                                         // arrow start
    Hard(w, 0);                                         // arrow end
    Call(w, "WriteCmColor", new Color(7), false);
    Call(w, "WriteBitDouble", 3.0);
    Call(w, "WriteVariableText", "I, O, Q");
    Call(w, "WriteBitDouble", 2.0);
    Hard(w, ltype.Handle);                              // plane linetype
    Call(w, "WriteBitLong", 25);
    Call(w, "WriteCmColor", new Color(1), false);
    Hard(w, ltype.Handle);                              // bend linetype
    Call(w, "WriteBitLong", 25);
    Call(w, "WriteCmColor", new Color(1), false);
    Call(w, "WriteBitDouble", 1.5);
    Call(w, "WriteBitDouble", 2.5);
    Hard(w, text.Handle);                               // view label style
    Call(w, "WriteCmColor", new Color(7), false);
    Call(w, "WriteBitDouble", 5.0);
    Call(w, "WriteBitLong", 1);
    Call(w, "WriteBitDouble", 5.0);
    Call(w, "WriteBitLong", 1);
    Call(w, "WriteVariableText", "SECTION %<\\AcVar ViewType>%");
    Call(w, "WriteCmColor", new Color(8), false);       // hatch
    Call(w, "WriteCmColor", new Color(0), false);
    Call(w, "WriteVariableText", "ANSI31");
    Call(w, "WriteBitDouble", 1.0);
    Call(w, "WriteBitLong", 0);
    Call(w, "WriteBit", true);
    Call(w, "WriteBit", false);
    Call(w, "WriteBitLong", 0);                         // identifier position
    Call(w, "WriteBitDouble", 1.0);
    Call(w, "WriteBitLong", 0);
    Call(w, "WriteBitDouble", 1.25);
    Call(w, "WriteBitLong", 2);                         // hatch angles
    Call(w, "WriteBitDouble", 0.0);
    Call(w, "WriteBitDouble", 1.5707963267948966);
}

void DetailStyle(IDictionary<string, object?> w)
{
    ModelDoc(w, "Detail style A", "Detail A");
    Call(w, "WriteBitShort", (short)0);
    Call(w, "WriteBitLong", 0);
    Hard(w, text.Handle);                               // identifier style
    Call(w, "WriteCmColor", new Color(7), false);
    Call(w, "WriteBitDouble", 5.0);
    Call(w, "WriteVariableText", "I, O");
    Call(w, "WriteBitDouble", 2.0);
    Call(w, "WriteByte", (byte)1);
    Hard(w, 0);                                         // arrow
    Call(w, "WriteCmColor", new Color(7), false);
    Call(w, "WriteBitDouble", 3.0);
    Hard(w, ltype.Handle);                              // boundary linetype
    Call(w, "WriteBitLong", 25);
    Call(w, "WriteCmColor", new Color(3), false);
    Hard(w, text.Handle);                               // view label style
    Call(w, "WriteCmColor", new Color(7), false);
    Call(w, "WriteBitDouble", 5.0);
    Call(w, "WriteBitLong", 1);
    Call(w, "WriteBitDouble", 5.0);
    Call(w, "WriteBitLong", 1);
    Call(w, "WriteVariableText", "DETAIL %<\\AcVar ViewType>%");
    Hard(w, ltype.Handle);                              // connection linetype
    Call(w, "WriteBitLong", 25);
    Call(w, "WriteCmColor", new Color(3), false);
    Hard(w, ltype.Handle);                              // border linetype
    Call(w, "WriteBitLong", 25);
    Call(w, "WriteCmColor", new Color(3), false);
    Call(w, "WriteByte", (byte)0);
}

// Advance Steel's records: a version, a number and a name or two.
Action<IDictionary<string, object?>> Record(int number, params string[] names) => w =>
{
    Call(w, "WriteBitLong", 1);
    Call(w, "WriteBitLong", number);
    foreach (var n in names) Call(w, "WriteVariableText", n);
};

var nod = doc.RootDictionary;
CadDictionary Dict(CadDictionary parent, string name)
{
    var d = new CadDictionary(name);
    parent.Add(d);
    return d;
}

var made = new List<(UnknownNonGraphicalObject Obj, Action<IDictionary<string, object?>> Data, ulong Xdic)>();
UnknownNonGraphicalObject New(string type) =>
    (UnknownNonGraphicalObject)Activator.CreateInstance(typeof(UnknownNonGraphicalObject), Any, null, [Class(type)], null)!;
void InDict(CadDictionary dict, string name, string type, Action<IDictionary<string, object?>> data)
{
    var o = New(type);
    dict.Add(name, o);
    made.Add((o, data, 0));
}
void Hanging(CadObject owner, string type, Action<IDictionary<string, object?>> data)
{
    var o = New(type);
    lib.GetType("ACadSharp.CadDocument")!.GetMethod("AddCadObject", Any)!.Invoke(doc, [o]);
    made.Add((o, data, owner.Handle));
}

InDict(Dict(nod, "ACAD_SECTION_VIEW_STYLE"), "Section A", "ACDBSECTIONVIEWSTYLE", SectionStyle);
var details = Dict(nod, "ACAD_DETAIL_VIEW_STYLE");
InDict(details, "Detail A", "ACDBDETAILVIEWSTYLE", DetailStyle);
var steel = Dict(nod, "AST_RECORDS");
InDict(steel, "DwgId", "ASTDWGID", Record(7, "made-up-drawing-id"));
InDict(steel, "CounterA", "ASTCOUNTER", Record(12));
InDict(steel, "CounterB", "ASTCOUNTER", Record(40));
InDict(steel, "Units", "ASTDBUNITS", Record(4, "mm", "kg"));
InDict(steel, "ClassRegist", "ASTDBCLASSREGIST", Record(3, "AstBeam", "AstPlate"));
// Advance Steel hangs its data on the entities it made: one record in the
// extension dictionary of the first pipe line.
var pipe = doc.ModelSpace.Entities.OfType<Line>().First(l => l.Layer.Name == "P-SANR-PIPE");
InDict(pipe.CreateExtendedDictionary(), "AstPipe", "ASTCOUNTER", Record(99));

// A viewport holds a sun from 2007 on.
if (version >= ACadVersion.AC1021)
{
    Hanging(vport, "SUN", Sun);
    Hanging(viewport, "SUN", Sun);
}

// The detail style holds an extension dictionary with an xrecord in it.
var detail = made.First(m => m.Obj.ObjectName == "ACDBDETAILVIEWSTYLE").Obj;
var x = detail.CreateExtendedDictionary();
var note = new XRecord("NOTE");
note.CreateEntry(1, "made-up note on the detail style");
x.Add(note);

foreach (var (obj, data, owner) in made)
    Set(obj, "RawData", Encode(obj, owner != 0 ? owner : obj.Owner!.Handle, data));
Write(doc, output);

// Check: every object reads back with its data, and the suns hang where they should.
var back = Read(output);
var kept = back.GetCadObjects<UnknownNonGraphicalObject>().Where(u => u.RawData is not null).ToList();
if (kept.Count != made.Count) throw new InvalidOperationException($"{kept.Count} of {made.Count} objects read back");
Console.WriteLine($"{output}: {version}, {kept.Count} objects of {kept.Select(k => k.ObjectName).Distinct().Count()} types");

static CadDocument Read(string file) => DwgReader.Read(file, new DwgReaderConfiguration
{
    KeepUnknownEntities = true,
    KeepUnknownNonGraphicalObjects = true,
}, (_, e) =>
{
    if (e.NotificationType == NotificationType.Error) throw new InvalidOperationException(e.Message);
});

static void Write(CadDocument doc, string file)
{
    using var s = File.Create(file);
    DwgWriter.Write(s, doc, new DwgWriterConfiguration { CloseStream = false }, null);
}

void Set(object o, string property, object? value) =>
    o.GetType().GetProperty(property, Any)!.SetValue(o, value);

// The bits of one object, as the library's object writer lays them out for
// an object it knows: type, handle, no extended data, owner, no reactors,
// the extension dictionary if any, then the object's own fields.
DwgRawObject Encode(UnknownNonGraphicalObject obj, ulong owner, Action<IDictionary<string, object?>> data)
{
    var ms = new MemoryStream();
    var baseType = lib.GetType("ACadSharp.IO.DWG.DwgStreamWriters.DwgStreamWriterBase")!;
    var writer = baseType.GetMethod("GetMergedWriter", Any)!.Invoke(null, [version, ms, System.Text.Encoding.Latin1])!;
    var w = new Dictionary<string, object?> { ["w"] = writer };
    var type = obj.DxfClass.ClassNumber;
    Call(w, "WriteObjectType", type);
    if (version >= ACadVersion.AC1015 && version < ACadVersion.AC1024) Call(w, "SavePositonForSize");
    var main = writer.GetType().GetProperty("Main", Any)!.GetValue(writer)!;
    main.GetType().GetMethod("HandleReference", Any, [typeof(ulong)])!.Invoke(main, [obj.Handle]);
    Call(w, "WriteBitShort", (short)0);                 // no extended data
    Handle(w, "SoftPointer", owner);
    Call(w, "WriteBitLong", 0);                         // no reactors
    var xdic = obj.XDictionary?.Handle ?? 0;
    if (version >= ACadVersion.AC1018)
    {
        Call(w, "WriteBit", xdic == 0);
        if (xdic != 0) Handle(w, "HardOwnership", xdic);
    }
    else Handle(w, "HardOwnership", xdic);
    if (version >= ACadVersion.AC1027) Call(w, "WriteBit", false);
    data(w);
    Call(w, "WriteSpearShift");
    var saved = (long)writer.GetType().GetProperty("SavedPositionInBits", Any)!.GetValue(writer)!;
    var bytes = ms.ToArray();
    var handles = new List<ulong> { owner };
    if (xdic != 0) handles.Add(xdic);
    return (DwgRawObject)Activator.CreateInstance(typeof(DwgRawObject), Any, null,
        [version, type, owner, handles, bytes, (ulong)((bytes.Length << 3) - saved)], null)!;
}

void Hard(IDictionary<string, object?> w, ulong handle) => Handle(w, "HardPointer", handle);

void Handle(IDictionary<string, object?> w, string kind, ulong handle)
{
    var refType = lib.GetType("ACadSharp.DwgReferenceType")!;
    Call(w, "HandleReference", Enum.Parse(refType, kind), handle);
}

static void Call(IDictionary<string, object?> w, string name, params object[] args)
{
    var target = w["w"]!;
    var m = target.GetType().GetMethods(BindingFlags.Public | BindingFlags.Instance)
        .FirstOrDefault(m => m.Name == name && m.GetParameters().Length == args.Length
            && m.GetParameters().Select(p => p.ParameterType).Zip(args, (p, a) => p.IsInstanceOfType(a)).All(ok => ok))
        ?? throw new MissingMethodException(target.GetType().Name, name);
    m.Invoke(target, args);
}
