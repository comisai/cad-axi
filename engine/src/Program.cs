using System.Reflection;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
using ACadSharp;

namespace CadAxi.Engine;

// The cad-axi engine. It is started once per command by the front end, with
// arguments only, and prints newline-delimited JSON records on stdout. It
// never reads stdin, never uses the network and writes only the path it is
// given with --out. Exit code 0 means success, 1 an error record, 2 usage.
internal static class Program
{
    private static int Main(string[] args)
    {
        // Standard output as a plain file, not the console: the console sets
        // itself up at the first write and needs memory then, which may be
        // just when there is none left.
        using var stdout = new FileStream(new SafeFileHandle(1, false), FileAccess.Write, 1);
        using var rec = new Records(stdout);
        try
        {
            if (args.Length == 0) throw new EngineError("usage");
            var o = Options.Parse(args, 1);
            StartWatchdog(rec, o.TimeLimitMs);
            return args[0] switch
            {
                "probe" => Probe(rec),
                "read" => Reader.Run(rec, o),
                "write" => Writer.Run(rec, o),
                "edit" => Writer.Edit(rec, o),
                _ => throw new EngineError("usage"),
            };
        }
        catch (EngineError e) when (e.Code != Memory.Code)
        {
            Last(rec, stdout, e.Code, e.Detail);
            return e.Code == "usage" ? 2 : 1;
        }
        catch (Exception e)
        {
            Last(rec, stdout, Memory.Exhausted(e) ? Memory.Code : "internal_error", null);
            return 1;
        }
    }

    // The error record, even when memory is short: should writing it fail,
    // the record is written again without the exception name, as bytes.
    private static void Last(Records rec, Stream stdout, string code, string? detail)
    {
        try
        {
            rec.Close("error", w =>
            {
                w.WriteString("code", code);
                if (detail is not null) w.WriteString("exception", detail);
            });
        }
        catch
        {
            try
            {
                stdout.Write(System.Text.Encoding.ASCII.GetBytes(
                    $"{{\"p\":{Records.Protocol},\"type\":\"error\",\"code\":\"{code}\"}}\n"));
                stdout.Flush();
            }
            catch { }
        }
    }

    private static int Probe(Records rec)
    {
        var acad = typeof(CadDocument).Assembly
            .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "unknown";
        var engine = typeof(Program).Assembly
            .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "unknown";
        rec.Close("probe", w =>
        {
            w.WriteString("engine", engine.Split('+')[0]);
            w.WriteString("acadsharp", acad.Split('+')[0]);
            w.WriteNumber("protocol", Records.Protocol);
            w.WriteString("platform", RuntimeInformation.RuntimeIdentifier);
            w.WriteNumber("heap_limit", GC.GetGCMemoryInfo().TotalAvailableMemoryBytes);
        });
        return 0;
    }

    // A file must never run forever: after the limit the engine prints one
    // error record and exits, whatever it was doing.
    private static void StartWatchdog(Records rec, int limitMs)
    {
        var timer = new Thread(() =>
        {
            Thread.Sleep(limitMs);
            rec.Close("error", w => w.WriteString("code", "timed_out"));
            Environment.Exit(1);
        })
        { IsBackground = true };
        timer.Start();
    }
}
