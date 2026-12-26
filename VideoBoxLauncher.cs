using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

[assembly: AssemblyTitle("VideoBox 视频收纳箱")]
[assembly: AssemblyProduct("VideoBox 视频收纳箱")]
[assembly: AssemblyDescription("全格式本地短视频收纳箱播放器")]
[assembly: AssemblyVersion("3.2.0.0")]
[assembly: AssemblyFileVersion("3.2.0.0")]

class Program
{
    const uint PM_NOREMOVE = 0x0000;
    const uint WM_TIMER = 0x0113;
    const uint STARTF_USESHOWWINDOW = 0x00000001;
    const uint STARTF_FORCEOFFFEEDBACK = 0x00000080;
    const short SW_SHOWNORMAL = 1;
    const int ASFW_ANY = -1;
    const uint CREATE_NO_WINDOW = 0x08000000;
    const uint DETACHED_PROCESS = 0x00000008;

    [StructLayout(LayoutKind.Sequential)]
    struct POINT
    {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MSG
    {
        public IntPtr hwnd;
        public uint message;
        public IntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public POINT pt;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO
    {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX;
        public int dwY;
        public int dwXSize;
        public int dwYSize;
        public int dwXCountChars;
        public int dwYCountChars;
        public int dwFillAttribute;
        public uint dwFlags;
        public short wShowWindow;
        public short cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput;
        public IntPtr hStdOutput;
        public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct PROCESS_INFORMATION
    {
        public IntPtr hProcess;
        public IntPtr hThread;
        public uint dwProcessId;
        public uint dwThreadId;
    }

    [DllImport("user32.dll")]
    static extern bool PeekMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax, uint wRemoveMsg);

    [DllImport("user32.dll")]
    static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

    [DllImport("user32.dll")]
    static extern bool TranslateMessage(ref MSG lpMsg);

    [DllImport("user32.dll")]
    static extern IntPtr DispatchMessage(ref MSG lpMsg);

    [DllImport("user32.dll")]
    static extern IntPtr SetTimer(IntPtr hWnd, IntPtr nIDEvent, uint uElapse, IntPtr lpTimerFunc);

    [DllImport("user32.dll")]
    static extern bool KillTimer(IntPtr hWnd, IntPtr uIDEvent);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcessW(
        string lpApplicationName,
        StringBuilder lpCommandLine,
        IntPtr lpProcessAttributes,
        IntPtr lpThreadAttributes,
        bool bInheritHandles,
        uint dwCreationFlags,
        IntPtr lpEnvironment,
        string lpCurrentDirectory,
        ref STARTUPINFO lpStartupInfo,
        out PROCESS_INFORMATION lpProcessInformation
    );

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr hObject);

    [DllImport("user32.dll")]
    static extern bool AllowSetForegroundWindow(int dwProcessId);

    /// <summary>
    /// Creates a Win32 message queue and enters GetMessage briefly so Windows Shell's
    /// WaitForInputIdle resolves immediately instead of spinning the AppStarting cursor for 5s.
    /// </summary>
    static void SatisfyShellInputIdle(int holdMs)
    {
        try
        {
            MSG msg;
            PeekMessage(out msg, IntPtr.Zero, 0, 0, PM_NOREMOVE);
            IntPtr timerId = SetTimer(IntPtr.Zero, IntPtr.Zero, (uint)Math.Max(10, holdMs), IntPtr.Zero);
            while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0)
            {
                if (msg.message == WM_TIMER && msg.wParam == timerId)
                {
                    break;
                }
                TranslateMessage(ref msg);
                DispatchMessage(ref msg);
            }
            if (timerId != IntPtr.Zero)
            {
                KillTimer(IntPtr.Zero, timerId);
            }
        }
        catch
        {
        }
    }

    static bool IsPortFreeFast(int port)
    {
        try
        {
            using (Socket s = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp))
            {
                s.Bind(new IPEndPoint(IPAddress.Loopback, port));
                return true;
            }
        }
        catch
        {
            return false;
        }
    }

    static string EscapeJsonString(string s)
    {
        if (s == null) return "";
        StringBuilder sb = new StringBuilder(s.Length + 8);
        foreach (char c in s)
        {
            switch (c)
            {
                case '\\': sb.Append("\\\\"); break;
                case '"': sb.Append("\\\""); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (c < ' ')
                        sb.AppendFormat("\\u{0:X4}", (int)c);
                    else
                        sb.Append(c);
                    break;
            }
        }
        return sb.ToString();
    }

    static int TryForwardDirectToRunningInstance(string baseDir, string filePath)
    {
        // Returns: 1 = forwarded ok, 0 = not running, -1 = closing (503)
        if (string.IsNullOrWhiteSpace(filePath)) return 0;

        int recordedPort = 0;
        try
        {
            string portFile = Path.Combine(baseDir, "data", ".running_port");
            if (File.Exists(portFile))
            {
                int.TryParse(File.ReadAllText(portFile, Encoding.UTF8).Trim(), out recordedPort);
            }
        }
        catch
        {
        }

        int[] candidates = (recordedPort > 0 && recordedPort != 18765)
            ? new int[] { recordedPort, 18765 }
            : new int[] { 18765 };

        bool sawClosing = false;
        foreach (int port in candidates)
        {
            // Avoid 2-second Windows loopback TCP SYN stall when nothing is listening
            if (IsPortFreeFast(port)) continue;

            try
            {
                string baseUrl = "http://127.0.0.1:" + port;
                HttpWebRequest pingReq = (HttpWebRequest)WebRequest.Create(baseUrl + "/api/ping");
                pingReq.Method = "GET";
                pingReq.Proxy = null;
                pingReq.Timeout = 600;
                pingReq.ReadWriteTimeout = 600;
                using (HttpWebResponse pingResp = (HttpWebResponse)pingReq.GetResponse())
                using (StreamReader sr = new StreamReader(pingResp.GetResponseStream(), Encoding.UTF8))
                {
                    string body = sr.ReadToEnd();
                    if (body.IndexOf("VideoBox", StringComparison.Ordinal) < 0)
                        continue;
                    if (body.IndexOf("\"ok\":true", StringComparison.OrdinalIgnoreCase) < 0 &&
                        body.IndexOf("\"ok\": true", StringComparison.OrdinalIgnoreCase) < 0)
                    {
                        sawClosing = true;
                        continue;
                    }
                }

                string json = "{\"path\":\"" + EscapeJsonString(filePath) + "\"}";
                byte[] payload = Encoding.UTF8.GetBytes(json);
                HttpWebRequest openReq = (HttpWebRequest)WebRequest.Create(baseUrl + "/api/open-file");
                openReq.Method = "POST";
                openReq.ContentType = "application/json; charset=utf-8";
                openReq.Proxy = null;
                openReq.Timeout = 2000;
                openReq.ReadWriteTimeout = 2000;
                openReq.ContentLength = payload.Length;
                using (Stream reqStream = openReq.GetRequestStream())
                {
                    reqStream.Write(payload, 0, payload.Length);
                }
                using (HttpWebResponse openResp = (HttpWebResponse)openReq.GetResponse())
                using (StreamReader sr2 = new StreamReader(openResp.GetResponseStream(), Encoding.UTF8))
                {
                    string resBody = sr2.ReadToEnd();
                    if (resBody.IndexOf("\"ok\":true", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        resBody.IndexOf("\"ok\": true", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        return 1;
                    }
                }
            }
            catch (WebException wex)
            {
                HttpWebResponse errResp = wex.Response as HttpWebResponse;
                if (errResp != null && (int)errResp.StatusCode == 503)
                {
                    sawClosing = true;
                }
            }
            catch
            {
            }
        }
        return sawClosing ? -1 : 0;
    }

    static bool IsValidPythonw(string path)
    {
        if (string.IsNullOrWhiteSpace(path)) return false;
        if (path.IndexOf("\\Microsoft\\WindowsApps\\", StringComparison.OrdinalIgnoreCase) >= 0)
            return false;
        try
        {
            return File.Exists(path) && new FileInfo(path).Length > 0;
        }
        catch
        {
            return false;
        }
    }

    static string FindPythonw(string baseDir)
    {
        // Prefer bundled portable runtime next to VideoBox.exe for zero-dependency execution
        string[] bundledCandidates = new string[]
        {
            Path.Combine(baseDir, @"runtime\pythonw.exe"),
            Path.Combine(baseDir, "pythonw.exe")
        };
        foreach (string c in bundledCandidates)
        {
            if (IsValidPythonw(c)) return c;
        }

        string hintFile = Path.Combine(baseDir, ".win_pythonw.txt");
        if (File.Exists(hintFile))
        {
            string hinted = File.ReadAllText(hintFile, Encoding.UTF8).Trim();
            if (IsValidPythonw(hinted)) return hinted;
        }

        string userProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string[] fixedCandidates = new string[]
        {
            @"C:\ProgramData\Anaconda3\pythonw.exe",
            @"C:\ProgramData\Miniconda3\pythonw.exe",
            Path.Combine(userProfile, @"anaconda3\pythonw.exe"),
            Path.Combine(userProfile, @"miniconda3\pythonw.exe"),
            Path.Combine(localApp, @"Programs\Python\Python313\pythonw.exe"),
            Path.Combine(localApp, @"Programs\Python\Python312\pythonw.exe"),
            Path.Combine(localApp, @"Programs\Python\Python311\pythonw.exe"),
            Path.Combine(localApp, @"Programs\Python\Python310\pythonw.exe")
        };
        foreach (string c in fixedCandidates)
        {
            if (IsValidPythonw(c)) return c;
        }

        string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (string dir in pathEnv.Split(';'))
        {
            string trimmed = dir.Trim().Trim('"');
            if (string.IsNullOrEmpty(trimmed)) continue;
            string cand = Path.Combine(trimmed, "pythonw.exe");
            if (IsValidPythonw(cand)) return cand;
        }
        return null;
    }

    static string QuoteArg(string arg)
    {
        if (string.IsNullOrEmpty(arg)) return "\"\"";
        StringBuilder sb = new StringBuilder();
        sb.Append('"');
        int bsCount = 0;
        foreach (char c in arg)
        {
            if (c == '\\')
            {
                bsCount++;
            }
            else if (c == '"')
            {
                sb.Append('\\', bsCount * 2 + 1).Append('"');
                bsCount = 0;
            }
            else
            {
                if (bsCount > 0)
                {
                    sb.Append('\\', bsCount);
                    bsCount = 0;
                }
                sb.Append(c);
            }
        }
        if (bsCount > 0)
        {
            sb.Append('\\', bsCount * 2);
        }
        sb.Append('"');
        return sb.ToString();
    }

    static bool IsColdStartInProgress()
    {
        try
        {
            Mutex existing;
            if (Mutex.TryOpenExisting("Local\\VideoBox_Starting_Lock", out existing))
            {
                existing.Dispose();
                return true;
            }
        }
        catch
        {
        }
        return false;
    }

    static void LaunchDetachedNoCursorFeedback(string exePath, string argsLine, string workDir)
    {
        STARTUPINFO si = new STARTUPINFO();
        si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
        // Must use SW_SHOWNORMAL (not SW_HIDE!), otherwise WinForms/pywebview inherits SW_HIDE and opens an invisible window
        si.dwFlags = STARTF_FORCEOFFFEEDBACK | STARTF_USESHOWWINDOW;
        si.wShowWindow = SW_SHOWNORMAL;

        PROCESS_INFORMATION pi;
        StringBuilder cmdLine = new StringBuilder(QuoteArg(exePath) + " " + argsLine);
        if (CreateProcessW(
            exePath,
            cmdLine,
            IntPtr.Zero,
            IntPtr.Zero,
            false,
            CREATE_NO_WINDOW | DETACHED_PROCESS,
            IntPtr.Zero,
            workDir,
            ref si,
            out pi))
        {
            if (pi.hThread != IntPtr.Zero) CloseHandle(pi.hThread);
            if (pi.hProcess != IntPtr.Zero) CloseHandle(pi.hProcess);
            return;
        }

        try
        {
            Process.Start(new ProcessStartInfo
            {
                FileName = exePath,
                Arguments = argsLine,
                WorkingDirectory = workDir,
                UseShellExecute = false,
                CreateNoWindow = true
            });
        }
        catch
        {
        }
    }

    [STAThread]
    static int Main(string[] args)
    {
        string baseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');

        // Fast-path: if VideoBox is already running and a file path was passed, forward directly in C#
        if (args.Length > 0)
        {
            AllowSetForegroundWindow(ASFW_ANY);
            int fwd = TryForwardDirectToRunningInstance(baseDir, args[0]);
            if (fwd == 1)
            {
                SatisfyShellInputIdle(20);
                return 0;
            }
            // If old instance is mid-shutdown (503) or cold-starting, wait briefly so we don't drop the click or collide on WebView2 UserDataFolder
            if (fwd == -1 || IsColdStartInProgress())
            {
                for (int i = 0; i < 12; i++)
                {
                    Thread.Sleep(120);
                    fwd = TryForwardDirectToRunningInstance(baseDir, args[0]);
                    if (fwd == 1)
                    {
                        SatisfyShellInputIdle(20);
                        return 0;
                    }
                    if (fwd == 0 && !IsColdStartInProgress())
                        break;
                }
            }
        }

        string appPy = Path.Combine(baseDir, "app.py");
        string pythonw = FindPythonw(baseDir);

        if (string.IsNullOrEmpty(pythonw) || !File.Exists(appPy))
        {
            SatisfyShellInputIdle(15);
            return 1;
        }

        StringBuilder sb = new StringBuilder();
        sb.Append(QuoteArg(appPy));
        foreach (string a in args)
        {
            sb.Append(' ').Append(QuoteArg(a));
        }

        // Launch pythonw detached with STARTF_FORCEOFFFEEDBACK so Windows stops spinning the cursor
        LaunchDetachedNoCursorFeedback(pythonw, sb.ToString(), baseDir);
        SatisfyShellInputIdle(25);
        return 0;
    }
}
