using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

internal static class Launcher {
    // Each build gets its own directory. An update can be opened while an older drive is mounted.
    static void Extract(Assembly assembly, string folder, string name) {
        string target = Path.Combine(folder, name);
        if (File.Exists(target)) return;
        string temporary = Path.Combine(folder, Guid.NewGuid().ToString("N") + ".tmp");
        try {
            using (var source = assembly.GetManifestResourceStream(name))
            using (var output = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                source.CopyTo(output);
            }
            try { File.Move(temporary, target); }
            catch (IOException) { if (!File.Exists(target)) throw; }
        } finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }

    [STAThread] static int Main(string[] args) {
        bool check = args.Length == 1 && args[0] == "--check-ui";
        try {
            var assembly = Assembly.GetExecutingAssembly();
            string folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "CloudNest Unified", "app", assembly.ManifestModule.ModuleVersionId.ToString("N"));
            Directory.CreateDirectory(folder);
            foreach (string name in new[] { "CloudNest.exe", "cloudnest-engine.exe", "LICENSE-cgofuse.txt" })
                Extract(assembly, folder, name);
            var start = new ProcessStartInfo(Path.Combine(folder, "CloudNest.exe"), check ? "--check-ui" : "") {
                WorkingDirectory = folder, UseShellExecute = false
            };
            using (var ui = Process.Start(start)) {
                if (check) { ui.WaitForExit(); return ui.ExitCode; }
            }
            return 0;
        } catch (Exception ex) {
            if (!check) MessageBox.Show("Không mở được CloudNest. " + ex.Message, "CloudNest Drive");
            return 1;
        }
    }
}
