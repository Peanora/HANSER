using System;
using System.IO;
using System.Linq;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

class CountTokens
{
    static void Main(string[] args)
    {
        string inputDir = args.Length > 0 ? args[0] : "tmp";
        string outputCsv = args.Length > 1 ? args[1] : "files.csv";
        var opts = new CSharpParseOptions(preprocessorSymbols: new[]
        {
            "UNITY_EDITOR",
            "UNITY_STANDALONE_WIN",
            "UNITY_INCLUDE_TESTS",
            "UNITY_6000_0_OR_NEWER",
            "ENABLE_INPUT_SYSTEM",
        });

        using var writer = new StreamWriter(outputCsv);
        writer.WriteLine("version,section,file,lines,tokens,methods,statements,errors");

        foreach (var file in Directory.EnumerateFiles(inputDir, "*.cs", SearchOption.AllDirectories))
        {
            string rel = Path.GetRelativePath(inputDir, file).Replace('\\', '/');
            string ver = rel.Split('/')[0];
            string fileName = Path.GetFileName(rel);
            string role = rel.Contains("/Tests/") || new[] { "Checks.cs", "ExpansionChecks.cs", "Proof.cs" }.Contains(fileName)
                ? "test"
                : rel.Contains("/Editor/") ? "editor" : "game";

            var text = File.ReadAllText(file);
            var tree = CSharpSyntaxTree.ParseText(text, opts);
            var root = tree.GetRoot();
            int lines = text.Split('\n').Count(s => s.Trim().Length > 0);
            int tokens = root.DescendantTokens().Count(t => t.Span.Length > 0);
            int methods = root.DescendantNodes().OfType<BaseMethodDeclarationSyntax>().Count();
            int statements = root.DescendantNodes().OfType<StatementSyntax>().Count(s => !(s is BlockSyntax));
            int errors = tree.GetDiagnostics().Count(x => x.Severity == DiagnosticSeverity.Error);
            writer.WriteLine($"{ver},{role},{rel},{lines},{tokens},{methods},{statements},{errors}");
        }
    }
}
