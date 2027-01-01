// Installed in a disposable diagnostic project only. No listening port or command execution.
using System;
using System.IO;
using UnityEditor;
using UnityEditor.Compilation;
using UnityEditor.TestTools.TestRunner.Api;
using UnityEngine;

namespace Hanser.Diagnostics
{
    [InitializeOnLoad]
    internal static class HanserProbe
    {
        static readonly string Channel = Environment.GetEnvironmentVariable("HANSER_PROBE_CHANNEL");
        const string Active = "Hanser.Probe.Active";
        const string Refreshing = "Hanser.Probe.Refresh";
        static double nextPoll;
        static bool ready;

        static HanserProbe()
        {
            if (!Application.isBatchMode || string.IsNullOrEmpty(Channel)) return;
            EditorApplication.update += Poll;
            TestRunnerApi.RegisterTestCallback(new Results());
        }

        static string FileAt(string name) => Path.Combine(Channel, name);

        static void Reply(string id, string status)
        {
            SessionState.EraseString(Active);
            SessionState.EraseString(Refreshing);
            File.WriteAllText(FileAt(id + ".tmp"), status);
            File.Move(FileAt(id + ".tmp"), FileAt(id + ".done"));
        }

        static void Poll()
        {
            if (EditorApplication.timeSinceStartup < nextPoll) return;
            nextPoll = EditorApplication.timeSinceStartup + 0.1;
            if (File.Exists(FileAt("stop"))) { EditorApplication.Exit(0); return; }
            if (EditorApplication.isCompiling || EditorApplication.isUpdating || EditorApplication.isPlayingOrWillChangePlaymode) return;
            if (SessionState.GetString(Active, "") != "") return;
            if (!ready)
            {
                ready = true;
                if (!File.Exists(FileAt("ready"))) File.WriteAllText(FileAt("ready"), "ready");
            }
            string pending = SessionState.GetString(Refreshing, "");
            if (pending.Length > 0)
            {
                if (EditorUtility.scriptCompilationFailed) Reply(pending, "compile-error");
                else if (!waitingForReload) Reply(pending, "refreshed");
                return;
            }
            string file = FileAt("request");
            if (!File.Exists(file)) return;
            string[] lines = File.ReadAllLines(file);
            File.Delete(file);
            if (lines.Length != 3 || !Guid.TryParseExact(lines[0], "N", out _)) return;
            string id = lines[0];
            try
            {
                if (lines[1] == "refresh")
                {
                    // No acknowledgement from the old assembly. The key survives a domain reload.
                    SessionState.SetString(Refreshing, id);
                    waitingForReload = true;
                    AssetDatabase.Refresh(ImportAssetOptions.ForceSynchronousImport);
                    CompilationPipeline.RequestScriptCompilation();
                    nextPoll += 0.5;
                    return;
                }
                if (EditorUtility.scriptCompilationFailed) { Reply(id, "compile-error"); return; }
                if (lines[2].Length == 0) throw new InvalidOperationException("Missing test filter");
                TestMode mode = lines[1] == "editmode" ? TestMode.EditMode :
                    lines[1] == "playmode" ? TestMode.PlayMode : throw new InvalidOperationException("Unknown mode");
                var filter = new Filter { testMode = mode, groupNames = lines[2].Split(';') };
                SessionState.SetString(Active, id);
                ScriptableObject.CreateInstance<TestRunnerApi>().Execute(new ExecutionSettings(filter));
            }
            catch (Exception error)
            {
                Debug.LogException(error);
                Reply(id, "error");
            }
        }

        static bool waitingForReload;

        sealed class Results : ICallbacks
        {
            public void RunStarted(ITestAdaptor tests) {}
            public void TestStarted(ITestAdaptor test) {}
            public void TestFinished(ITestResultAdaptor result) {}
            public void RunFinished(ITestResultAdaptor result)
            {
                string id = SessionState.GetString(Active, "");
                if (id.Length == 0) return;
                try
                {
                    TestRunnerApi.SaveResultToFile(result, FileAt(id + ".xml"));
                    Reply(id, "complete");
                }
                catch (Exception error)
                {
                    Debug.LogException(error);
                    Reply(id, "error");
                }
            }
        }
    }
}
