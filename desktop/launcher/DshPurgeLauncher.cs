using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace DshPurgeDesktop
{
    internal static class Program
    {
        private const string MutexName = "Local\\dsh-purge-desktop-launcher";
        private static readonly object Gate = new object();
        private static string _readyLine = "";

        [STAThread]
        private static int Main(string[] args)
        {
            try
            {
                string exeDir = AppDomain.CurrentDomain.BaseDirectory;
                string dataDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "dsh-purge-desktop");
                Directory.CreateDirectory(dataDir);
                AppendLauncherLog(dataDir, "launcher start exeDir=" + exeDir);

                bool noWindow = Array.IndexOf(args, "--no-window") >= 0;
                bool created;
                using (Mutex mutex = new Mutex(true, MutexName, out created))
                {
                    if (!created)
                    {
                        Thread.Sleep(800);
                        string existing = TryReuseRunningServer(dataDir);
                        if (!string.IsNullOrEmpty(existing))
                        {
                            AppendLauncherLog(dataDir, "reuse server " + existing);
                            OpenAppWindow(existing);
                            return 0;
                        }
                    }

                    string serverJs = Path.Combine(exeDir, "app", "server.js");
                    string nodeExe = ResolveNode(exeDir);
                    if (!File.Exists(serverJs))
                    {
                        ShowError("安装不完整：找不到 app\\server.js。\n请重新解压发行包。");
                        return 2;
                    }
                    if (!File.Exists(nodeExe))
                    {
                        ShowError("安装不完整：找不到 runtime\\node.exe。\n请重新解压发行包，或安装 Node.js 24。");
                        return 2;
                    }

                    string token = Guid.NewGuid().ToString("N");
                    Process server = StartServer(nodeExe, serverJs, exeDir, dataDir, token);
                    if (server == null) return 3;

                    string readyJson = WaitForReady(server, 30000);
                    if (string.IsNullOrEmpty(readyJson))
                    {
                        string detail = Tail(GetStderr(), 2000);
                        AppendLauncherLog(dataDir, "server start failed: " + detail);
                        ShowError("本地服务启动失败。\n" + (string.IsNullOrEmpty(detail) ? "请查看 %LOCALAPPDATA%\\dsh-purge-desktop\\logs" : detail));
                        try { server.Kill(); } catch { }
                        return 4;
                    }

                    string url = ExtractJsonString(readyJson, "url");
                    if (string.IsNullOrEmpty(url))
                    {
                        ShowError("本地服务返回了空的启动地址。");
                        try { server.Kill(); } catch { }
                        return 5;
                    }
                    WriteReadyFile(dataDir, readyJson);
                    AppendLauncherLog(dataDir, "server ready " + url);
                    if (!noWindow) OpenAppWindow(url);
                }
                return 0;
            }
            catch (Exception ex)
            {
                try
                {
                    string dataDir = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "dsh-purge-desktop");
                    Directory.CreateDirectory(dataDir);
                    AppendLauncherLog(dataDir, ex.ToString());
                }
                catch { }
                ShowError("启动失败：" + ex.Message);
                return 1;
            }
        }

        private static string ResolveNode(string exeDir)
        {
            string bundled = Path.Combine(exeDir, "runtime", "node.exe");
            if (File.Exists(bundled)) return bundled;

            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string[] candidates = new string[]
            {
                Path.Combine(pf, "nodejs", "node.exe"),
                Path.Combine(pf86, "nodejs", "node.exe"),
                Path.Combine(local, "Programs", "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "scoop", "apps", "nodejs", "current", "node.exe")
            };
            for (int i = 0; i < candidates.Length; i++)
            {
                if (!string.IsNullOrEmpty(candidates[i]) && File.Exists(candidates[i])) return candidates[i];
            }
            return bundled;
        }

        private static Process StartServer(string nodeExe, string serverJs, string exeDir, string dataDir, string token)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = nodeExe;
                psi.Arguments = "\"" + serverJs + "\" --port 0 --token " + token + " --idle-minutes 30";
                psi.WorkingDirectory = Path.Combine(exeDir, "app");
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.EnvironmentVariables["DSH_PURGE_DESKTOP_QUIET"] = "1";

                Process process = new Process();
                process.StartInfo = psi;
                process.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (e.Data == null) return;
                    lock (Gate)
                    {
                        if (e.Data.StartsWith("DSH_PURGE_READY ", StringComparison.Ordinal))
                        {
                            _readyLine = e.Data;
                            Monitor.PulseAll(Gate);
                        }
                    }
                };
                process.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (e.Data == null) return;
                    lock (Gate)
                    {
                        _stderr.AppendLine(e.Data);
                        if (_stderr.Length > 12000)
                        {
                            _stderr.Remove(0, _stderr.Length - 8000);
                        }
                    }
                };
                process.Start();
                process.BeginOutputReadLine();
                process.BeginErrorReadLine();
                return process;
            }
            catch (Exception ex)
            {
                AppendLauncherLog(dataDir, "cannot start node: " + ex.Message);
                ShowError("无法启动 Node 运行时：" + ex.Message);
                return null;
            }
        }

        private static readonly StringBuilder _stderr = new StringBuilder();

        private static string GetStderr()
        {
            lock (Gate)
            {
                return _stderr.ToString();
            }
        }

        private static string WaitForReady(Process process, int timeoutMs)
        {
            int waited = 0;
            lock (Gate)
            {
                while (waited < timeoutMs)
                {
                    if (!string.IsNullOrEmpty(_readyLine)) return _readyLine.Substring("DSH_PURGE_READY ".Length);
                    if (process.HasExited) return "";
                    Monitor.Wait(Gate, 250);
                    waited += 250;
                }
            }
            return "";
        }

        private static string TryReuseRunningServer(string dataDir)
        {
            string readyFile = Path.Combine(dataDir, "ready.json");
            if (!File.Exists(readyFile)) return "";
            string json = "";
            try { json = File.ReadAllText(readyFile, Encoding.UTF8); } catch { return ""; }
            string port = ExtractJsonString(json, "port");
            string token = ExtractJsonString(json, "token");
            string url = ExtractJsonString(json, "url");
            if (string.IsNullOrEmpty(port) || string.IsNullOrEmpty(token) || string.IsNullOrEmpty(url)) return "";
            if (!HealthOk(port, token)) return "";
            return url;
        }

        private static bool HealthOk(string port, string token)
        {
            try
            {
                string health = "http://127.0.0.1:" + port + "/api/health?token=" + Uri.EscapeDataString(token);
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create(health);
                request.Timeout = 1500;
                request.ReadWriteTimeout = 1500;
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                {
                    if ((int)response.StatusCode != 200) return false;
                    using (StreamReader reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                    {
                        string body = reader.ReadToEnd();
                        return body.IndexOf("\"ok\":true", StringComparison.Ordinal) >= 0;
                    }
                }
            }
            catch
            {
                return false;
            }
        }

        private static void WriteReadyFile(string dataDir, string readyJson)
        {
            try
            {
                File.WriteAllText(Path.Combine(dataDir, "ready.json"), readyJson, new UTF8Encoding(false));
            }
            catch { }
        }

        private static void OpenAppWindow(string url)
        {
            string edge = ResolveEdge();
            string dataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "dsh-purge-desktop");
            if (!string.IsNullOrEmpty(edge))
            {
                try
                {
                    string profile = Path.Combine(dataDir, "edge-profile");
                    Directory.CreateDirectory(profile);
                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = edge;
                    psi.Arguments = "--app=\"" + url + "\" --user-data-dir=\"" + profile + "\" --no-first-run --no-default-browser-check --disable-features=Translate --window-size=1260,880";
                    psi.UseShellExecute = false;
                    Process.Start(psi);
                    AppendLauncherLog(dataDir, "edge started " + edge);
                    return;
                }
                catch (Exception ex)
                {
                    AppendLauncherLog(dataDir, "edge start failed: " + ex.Message);
                }
            }
            else
            {
                AppendLauncherLog(dataDir, "edge not found");
            }
            try
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
                AppendLauncherLog(dataDir, "fallback browser started");
            }
            catch (Exception ex)
            {
                ShowError("无法打开界面窗口：" + ex.Message);
            }
        }

        private static string ResolveEdge()
        {
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string[] candidates = new string[]
            {
                Path.Combine(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Microsoft", "Edge", "Application", "msedge.exe")
            };
            for (int i = 0; i < candidates.Length; i++)
            {
                if (!string.IsNullOrEmpty(candidates[i]) && File.Exists(candidates[i])) return candidates[i];
            }
            return "";
        }

        private static string ExtractJsonString(string json, string key)
        {
            if (string.IsNullOrEmpty(json)) return "";
            string pattern = "\"" + key + "\":\"";
            int index = json.IndexOf(pattern, StringComparison.Ordinal);
            if (index < 0) return "";
            index += pattern.Length;
            StringBuilder builder = new StringBuilder();
            for (; index < json.Length; index++)
            {
                char c = json[index];
                if (c == '\\' && index + 1 < json.Length)
                {
                    index++;
                    builder.Append(json[index]);
                    continue;
                }
                if (c == '"') break;
                builder.Append(c);
            }
            return builder.ToString();
        }

        private static string Tail(string text, int max)
        {
            if (string.IsNullOrEmpty(text)) return "";
            if (text.Length <= max) return text;
            return text.Substring(text.Length - max);
        }

        private static void AppendLauncherLog(string dataDir, string line)
        {
            try
            {
                Directory.CreateDirectory(Path.Combine(dataDir, "logs"));
                string fp = Path.Combine(dataDir, "logs", "launcher.log");
                File.AppendAllText(fp, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + line + Environment.NewLine, Encoding.UTF8);
            }
            catch { }
        }

        private static void ShowError(string message)
        {
            MessageBox.Show(message, "dsh-purge Desktop", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}
