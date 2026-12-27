using System.Collections;
using NUnit.Framework;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEngine.TestTools;

// SceneManager.LoadSceneAsync in PlayMode tests can conceal a missing editor startup.
public sealed class HANSEREditorEntry
{
    // Called once by the controller while importing the pristine template.
    // A serialized reference prevents stripping URP Lit from an otherwise empty build.
    public static void PrepareSurface()
    {
        const string file = "Assets/Resources/MinimalSurface.mat";
        if (AssetDatabase.LoadAssetAtPath<Material>(file)) return;
        var shader = Shader.Find("Universal Render Pipeline/Lit");
        if (!shader) throw new System.InvalidOperationException("URP Lit shader missing");
        if (!AssetDatabase.IsValidFolder("Assets/Resources"))
            AssetDatabase.CreateFolder("Assets", "Resources");
        var material = new Material(shader) { name = "MinimalSurface" };
        material.SetFloat("_Smoothness", 0.23f);
        AssetDatabase.CreateAsset(material, file);
        AssetDatabase.SaveAssets();
    }

    static bool HasVisibleContent()
    {
        var scene = SceneManager.GetActiveScene();
        foreach (var root in scene.GetRootGameObjects())
            foreach (var renderer in root.GetComponentsInChildren<Renderer>())
                if (renderer.enabled && renderer.gameObject.activeInHierarchy) return true;
        return false;
    }

    [UnityTest]
    public IEnumerator PlayShowsContentWithoutExplicitReload()
    {
        if (!EditorSettings.enterPlayModeOptionsEnabled ||
            (EditorSettings.enterPlayModeOptions & EnterPlayModeOptions.DisableSceneReload) == 0)
            yield break;

        var path = SceneUtility.GetScenePathByBuildIndex(0);
        Assert.IsFalse(string.IsNullOrEmpty(path), "Missing build entry scene");
        EditorSceneManager.OpenScene(path, OpenSceneMode.Single);
        var reloadDomain = (EditorSettings.enterPlayModeOptions & EnterPlayModeOptions.DisableDomainReload) == 0;
        yield return new EnterPlayMode(reloadDomain);
        for (int i = 0; i < 10; i++) yield return null;
        var direct = HasVisibleContent();

        // Leave an unmodified empty template valid. Compare the same build scene
        // after a load only when clicking Play produced no rendered objects.
        bool reloaded = false;
        if (!direct)
        {
            var operation = SceneManager.LoadSceneAsync(0);
            while (!operation.isDone) yield return null;
            for (int i = 0; i < 10; i++) yield return null;
            reloaded = HasVisibleContent();
        }
        yield return new ExitPlayMode();
        Assert.IsFalse(!direct && reloaded,
            "Editor Play has no renderers until an explicit reload. Initialize the active scene in an idempotent AfterSceneLoad callback as well as handling sceneLoaded.");
    }
}
