using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Ports;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace AggregatorComScannerRouter
{
    internal sealed class RouterConfig
    {
        public string ScannerPort = "COM3";
        public string VirtualOutPort = "COM10";
        public string OneCPortLabel = "COM11";
        public int BaudRate = 9600;
        public int IdleFlushMs = 90;
        public int KeyDelayMs = 2;
        public List<string> BrowserProcesses = new List<string>
        {
            "chrome",
            "msedge",
            "browser",
            "opera",
            "brave",
            "vivaldi",
            "firefox"
        };
        public List<string> BrowserTitleKeywords = new List<string>
        {
            "Автозапчасти"
        };

        public static RouterConfig Load(string path)
        {
            var cfg = new RouterConfig();
            if (!File.Exists(path))
            {
                Save(path, cfg);
                return cfg;
            }
            string json = File.ReadAllText(path, Encoding.UTF8);
            cfg.ScannerPort = ReadJsonString(json, "scannerPort", cfg.ScannerPort);
            cfg.VirtualOutPort = ReadJsonString(json, "virtualOutPort", cfg.VirtualOutPort);
            cfg.OneCPortLabel = ReadJsonString(json, "oneCPortLabel", cfg.OneCPortLabel);
            cfg.BaudRate = ReadJsonInt(json, "baudRate", cfg.BaudRate);
            cfg.IdleFlushMs = ReadJsonInt(json, "idleFlushMs", cfg.IdleFlushMs);
            cfg.KeyDelayMs = ReadJsonInt(json, "keyDelayMs", cfg.KeyDelayMs);
            var procs = ReadJsonStringArray(json, "browserProcesses");
            if (procs.Count > 0) cfg.BrowserProcesses = procs;
            var titles = ReadJsonStringArray(json, "browserTitleKeywords");
            if (titles.Count > 0) cfg.BrowserTitleKeywords = titles;
            return cfg;
        }

        public static void Save(string path, RouterConfig cfg)
        {
            var sb = new StringBuilder();
            sb.AppendLine("{");
            sb.AppendLine("  \"scannerPort\": \"" + EscapeJson(cfg.ScannerPort) + "\",");
            sb.AppendLine("  \"virtualOutPort\": \"" + EscapeJson(cfg.VirtualOutPort) + "\",");
            sb.AppendLine("  \"oneCPortLabel\": \"" + EscapeJson(cfg.OneCPortLabel) + "\",");
            sb.AppendLine("  \"baudRate\": " + cfg.BaudRate + ",");
            sb.AppendLine("  \"idleFlushMs\": " + cfg.IdleFlushMs + ",");
            sb.AppendLine("  \"keyDelayMs\": " + cfg.KeyDelayMs + ",");
            sb.AppendLine("  \"browserProcesses\": " + FormatStringArray(cfg.BrowserProcesses) + ",");
            sb.AppendLine("  \"browserTitleKeywords\": " + FormatStringArray(cfg.BrowserTitleKeywords));
            sb.AppendLine("}");
            File.WriteAllText(path, sb.ToString(), new UTF8Encoding(false));
        }

        private static string EscapeJson(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            return s.Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        private static string FormatStringArray(List<string> items)
        {
            var sb = new StringBuilder("[");
            for (int i = 0; i < items.Count; i++)
            {
                if (i > 0) sb.Append(", ");
                sb.Append("\"").Append(EscapeJson(items[i])).Append("\"");
            }
            sb.Append("]");
            return sb.ToString();
        }

        private static string ReadJsonString(string json, string key, string fallback)
        {
            var m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");
            if (!m.Success) return fallback;
            return Regex.Unescape(m.Groups[1].Value).Trim();
        }

        private static int ReadJsonInt(string json, string key, int fallback)
        {
            var m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(\\d+)");
            int val;
            if (!m.Success || !int.TryParse(m.Groups[1].Value, out val)) return fallback;
            return val;
        }

        private static List<string> ReadJsonStringArray(string json, string key)
        {
            var result = new List<string>();
            var m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\\[([^\\]]*)\\]");
            if (!m.Success) return result;
            foreach (Match item in Regex.Matches(m.Groups[1].Value, "\"((?:\\\\.|[^\"\\\\])*)\""))
            {
                string val = Regex.Unescape(item.Groups[1].Value).Trim();
                if (val.Length > 0) result.Add(val);
            }
            return result;
        }
    }

    internal static class NativeWin32
    {
        public const uint INPUT_KEYBOARD = 1;
        public const uint KEYEVENTF_KEYUP = 0x0002;
        public const uint KEYEVENTF_UNICODE = 0x0004;
        public const uint KEYEVENTF_SCANCODE = 0x0008;

        public const ushort SCAN_LSHIFT = 0x2A;
        public const ushort SCAN_F7 = 0x41;
        public const ushort SCAN_ENTER = 0x1C;

        [StructLayout(LayoutKind.Sequential)]
        public struct INPUT
        {
            public uint type;
            public InputUnion u;
        }

        [StructLayout(LayoutKind.Explicit)]
        public struct InputUnion
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
            [FieldOffset(0)] public HARDWAREINPUT hi;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct HARDWAREINPUT
        {
            public uint uMsg;
            public ushort wParamL;
            public ushort wParamH;
        }

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        [DllImport("user32.dll")]
        public static extern bool DestroyIcon(IntPtr hIcon);

        private struct ScanSpec
        {
            public ushort Scan;
            public bool Shift;
            public ScanSpec(ushort scan, bool shift)
            {
                Scan = scan;
                Shift = shift;
            }
        }

        private static readonly Dictionary<char, ScanSpec> AsciiToScan = BuildScanMap();

        private static Dictionary<char, ScanSpec> BuildScanMap()
        {
            var m = new Dictionary<char, ScanSpec>();
            AddPair(m, '1', '!', 0x02);
            AddPair(m, '2', '@', 0x03);
            AddPair(m, '3', '#', 0x04);
            AddPair(m, '4', '$', 0x05);
            AddPair(m, '5', '%', 0x06);
            AddPair(m, '6', '^', 0x07);
            AddPair(m, '7', '&', 0x08);
            AddPair(m, '8', '*', 0x09);
            AddPair(m, '9', '(', 0x0A);
            AddPair(m, '0', ')', 0x0B);
            AddPair(m, '-', '_', 0x0C);
            AddPair(m, '=', '+', 0x0D);
            AddPair(m, 'q', 'Q', 0x10);
            AddPair(m, 'w', 'W', 0x11);
            AddPair(m, 'e', 'E', 0x12);
            AddPair(m, 'r', 'R', 0x13);
            AddPair(m, 't', 'T', 0x14);
            AddPair(m, 'y', 'Y', 0x15);
            AddPair(m, 'u', 'U', 0x16);
            AddPair(m, 'i', 'I', 0x17);
            AddPair(m, 'o', 'O', 0x18);
            AddPair(m, 'p', 'P', 0x19);
            AddPair(m, '[', '{', 0x1A);
            AddPair(m, ']', '}', 0x1B);
            AddPair(m, 'a', 'A', 0x1E);
            AddPair(m, 's', 'S', 0x1F);
            AddPair(m, 'd', 'D', 0x20);
            AddPair(m, 'f', 'F', 0x21);
            AddPair(m, 'g', 'G', 0x22);
            AddPair(m, 'h', 'H', 0x23);
            AddPair(m, 'j', 'J', 0x24);
            AddPair(m, 'k', 'K', 0x25);
            AddPair(m, 'l', 'L', 0x26);
            AddPair(m, ';', ':', 0x27);
            AddPair(m, '\'', '"', 0x28);
            AddPair(m, '`', '~', 0x29);
            AddPair(m, '\\', '|', 0x2B);
            AddPair(m, 'z', 'Z', 0x2C);
            AddPair(m, 'x', 'X', 0x2D);
            AddPair(m, 'c', 'C', 0x2E);
            AddPair(m, 'v', 'V', 0x2F);
            AddPair(m, 'b', 'B', 0x30);
            AddPair(m, 'n', 'N', 0x31);
            AddPair(m, 'm', 'M', 0x32);
            AddPair(m, ',', '<', 0x33);
            AddPair(m, '.', '>', 0x34);
            AddPair(m, '/', '?', 0x35);
            m[' '] = new ScanSpec(0x39, false);
            return m;
        }

        private static void AddPair(Dictionary<char, ScanSpec> m, char normal, char shifted, ushort scan)
        {
            m[normal] = new ScanSpec(scan, false);
            m[shifted] = new ScanSpec(scan, true);
        }

        public static bool GetForegroundInfo(out string processName, out string windowTitle)
        {
            processName = "";
            windowTitle = "";
            IntPtr hwnd = GetForegroundWindow();
            if (hwnd == IntPtr.Zero) return false;

            var sb = new StringBuilder(512);
            GetWindowText(hwnd, sb, sb.Capacity);
            windowTitle = sb.ToString();

            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            if (pid == 0) return false;
            try
            {
                using (var proc = Process.GetProcessById((int)pid))
                {
                    processName = proc.ProcessName ?? "";
                }
                return true;
            }
            catch
            {
                return false;
            }
        }

        public static void SendBarcodeWithF7(string barcode, int keyDelayMs)
        {
            if (string.IsNullOrEmpty(barcode)) return;
            int delay = Math.Max(0, Math.Min(keyDelayMs, 20));

            SendScanKey(SCAN_F7, false);
            if (delay > 0) Thread.Sleep(delay + 2);

            for (int i = 0; i < barcode.Length; i++)
            {
                char ch = barcode[i];
                ScanSpec spec;
                if (AsciiToScan.TryGetValue(ch, out spec))
                {
                    SendScanKey(spec.Scan, spec.Shift);
                }
                else
                {
                    SendUnicodeChar(ch);
                }
                if (delay > 0) Thread.Sleep(delay);
            }

            SendScanKey(SCAN_ENTER, false);
        }

        private static void SendScanKey(ushort scanCode, bool withShift)
        {
            var inputs = new List<INPUT>(4);
            if (withShift) inputs.Add(MakeScanInput(SCAN_LSHIFT, false));
            inputs.Add(MakeScanInput(scanCode, false));
            inputs.Add(MakeScanInput(scanCode, true));
            if (withShift) inputs.Add(MakeScanInput(SCAN_LSHIFT, true));
            INPUT[] arr = inputs.ToArray();
            SendInput((uint)arr.Length, arr, Marshal.SizeOf(typeof(INPUT)));
        }

        private static void SendUnicodeChar(char ch)
        {
            INPUT[] arr = new INPUT[2];
            arr[0] = new INPUT
            {
                type = INPUT_KEYBOARD,
                u = new InputUnion
                {
                    ki = new KEYBDINPUT
                    {
                        wVk = 0,
                        wScan = ch,
                        dwFlags = KEYEVENTF_UNICODE
                    }
                }
            };
            arr[1] = new INPUT
            {
                type = INPUT_KEYBOARD,
                u = new InputUnion
                {
                    ki = new KEYBDINPUT
                    {
                        wVk = 0,
                        wScan = ch,
                        dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP
                    }
                }
            };
            SendInput((uint)arr.Length, arr, Marshal.SizeOf(typeof(INPUT)));
        }

        private static INPUT MakeScanInput(ushort scanCode, bool keyUp)
        {
            return new INPUT
            {
                type = INPUT_KEYBOARD,
                u = new InputUnion
                {
                    ki = new KEYBDINPUT
                    {
                        wVk = 0,
                        wScan = scanCode,
                        dwFlags = KEYEVENTF_SCANCODE | (keyUp ? KEYEVENTF_KEYUP : 0)
                    }
                }
            };
        }
    }

    internal sealed class TrayAppContext : ApplicationContext
    {
        private readonly string _appDir;
        private readonly string _configPath;
        private readonly string _logPath;
        private readonly object _logLock = new object();
        private readonly object _portLock = new object();
        private readonly ManualResetEvent _stopEvent = new ManualResetEvent(false);

        private RouterConfig _config;
        private SerialPort _scannerPort;
        private SerialPort _virtualPort;
        private Thread _workerThread;

        private readonly NotifyIcon _trayIcon;
        private readonly ToolStripMenuItem _statusItem;
        private readonly ToolStripMenuItem _lastScanItem;
        private readonly Icon _iconOk;
        private readonly Icon _iconWarn;

        private string _scannerState = "подключение...";
        private string _virtualState = "подключение...";
        private string _lastScanText = "Последний скан: —";
        private volatile bool _reconnectRequested;

        public TrayAppContext(string appDir)
        {
            _appDir = appDir;
            _configPath = Path.Combine(appDir, "config.json");
            _logPath = Path.Combine(appDir, "router.log");
            _config = RouterConfig.Load(_configPath);

            _iconOk = CreateStatusIcon(Color.FromArgb(25, 135, 84));
            _iconWarn = CreateStatusIcon(Color.FromArgb(217, 119, 6));

            _statusItem = new ToolStripMenuItem("Запуск...") { Enabled = false };
            _lastScanItem = new ToolStripMenuItem(_lastScanText) { Enabled = false };

            var menu = new ContextMenuStrip();
            menu.Items.Add(_statusItem);
            menu.Items.Add(_lastScanItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Переподключить порты", null, (s, e) => RequestReconnect());
            menu.Items.Add("Открыть config.json", null, (s, e) => OpenShellFile(_configPath));
            menu.Items.Add("Открыть журнал (router.log)", null, (s, e) => OpenShellFile(_logPath));
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Выход", null, (s, e) => ExitThread());

            _trayIcon = new NotifyIcon
            {
                Icon = _iconWarn,
                ContextMenuStrip = menu,
                Visible = true,
                Text = "COM-роутер сканера"
            };

            UpdateTrayUi();
            Log("Запуск COM-роутера: scanner=" + _config.ScannerPort + ", virtualOut=" + _config.VirtualOutPort + " (1С: " + _config.OneCPortLabel + "), baud=" + _config.BaudRate);

            _workerThread = new Thread(WorkerLoop)
            {
                IsBackground = true,
                Name = "ComScannerRouterWorker"
            };
            _workerThread.Start();
        }

        private void RequestReconnect()
        {
            try
            {
                _config = RouterConfig.Load(_configPath);
            }
            catch (Exception ex)
            {
                Log("Ошибка чтения config.json: " + ex.Message);
            }
            _reconnectRequested = true;
            ClosePorts();
            Log("Запрошено переподключение портов.");
        }

        private void OpenShellFile(string filePath)
        {
            try
            {
                if (!File.Exists(filePath)) File.WriteAllText(filePath, "", Encoding.UTF8);
                Process.Start(new ProcessStartInfo(filePath) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                Log("Не удалось открыть файл " + filePath + ": " + ex.Message);
            }
        }

        private void WorkerLoop()
        {
            var browserBuffer = new StringBuilder();
            long lastBrowserByteTicks = 0;
            bool burstTargetBrowser = false;
            bool burstActive = false;
            long lastBurstByteTicks = 0;

            byte[] readBuf = new byte[512];
            long nextVirtualRetryTicks = 0;

            while (!_stopEvent.WaitOne(0))
            {
                if (_reconnectRequested)
                {
                    _reconnectRequested = false;
                    ClosePorts();
                    browserBuffer.Clear();
                    burstActive = false;
                }

                // 1. Ensure physical scanner port is open
                if (_scannerPort == null || !_scannerPort.IsOpen)
                {
                    TryOpenScannerPort();
                    if (_scannerPort == null || !_scannerPort.IsOpen)
                    {
                        _stopEvent.WaitOne(2000);
                        continue;
                    }
                }

                // 2. Ensure virtual out port (to 1C) is open (retry every 3s if missing/busy)
                long nowTicks = Environment.TickCount;
                if ((_virtualPort == null || !_virtualPort.IsOpen) && (nextVirtualRetryTicks == 0 || unchecked(nowTicks - nextVirtualRetryTicks) >= 0))
                {
                    TryOpenVirtualPort();
                    nextVirtualRetryTicks = unchecked(Environment.TickCount + 3000);
                }

                // 3. Flush idle browser barcode burst if scanner has no CR/LF suffix
                if (browserBuffer.Length > 0 && unchecked(Environment.TickCount - lastBrowserByteTicks) >= _config.IdleFlushMs)
                {
                    FlushBrowserBarcode(browserBuffer);
                    burstActive = false;
                }

                if (burstActive && unchecked(Environment.TickCount - lastBurstByteTicks) >= 250)
                {
                    burstActive = false;
                }

                // 4. Read incoming bytes from physical scanner
                int bytesRead = 0;
                try
                {
                    bytesRead = _scannerPort.Read(readBuf, 0, readBuf.Length);
                }
                catch (TimeoutException)
                {
                    continue;
                }
                catch (Exception ex)
                {
                    if (!_stopEvent.WaitOne(0) && !_reconnectRequested)
                    {
                        Log("Потеряно соединение со сканером " + _config.ScannerPort + ": " + ex.Message);
                    }
                    CloseScannerPort();
                    browserBuffer.Clear();
                    burstActive = false;
                    _stopEvent.WaitOne(1500);
                    continue;
                }

                if (bytesRead <= 0) continue;

                long rxTicks = Environment.TickCount;
                if (!burstActive || unchecked(rxTicks - lastBurstByteTicks) >= 250)
                {
                    burstTargetBrowser = IsAggregatorForeground();
                    burstActive = true;
                }
                lastBurstByteTicks = rxTicks;

                if (!burstTargetBrowser)
                {
                    // Transparent, zero-delay byte-for-byte forwarding to 1C via virtual COM pair!
                    ForwardRawToOneC(readBuf, bytesRead);
                }
                else
                {
                    string chunk = Encoding.UTF8.GetString(readBuf, 0, bytesRead);
                    lastBrowserByteTicks = rxTicks;
                    for (int i = 0; i < chunk.Length; i++)
                    {
                        char ch = chunk[i];
                        if (ch == '\r' || ch == '\n' || ch == '\t' || ch == '\u0003' || ch == '\u0004')
                        {
                            if (browserBuffer.Length > 0)
                            {
                                FlushBrowserBarcode(browserBuffer);
                            }
                            burstActive = false;
                            continue;
                        }
                        if (browserBuffer.Length < 220)
                        {
                            browserBuffer.Append(ch);
                        }
                    }
                }
            }

            ClosePorts();
        }

        private bool IsAggregatorForeground()
        {
            string procName;
            string title;
            if (!NativeWin32.GetForegroundInfo(out procName, out title)) return false;

            bool procMatches = false;
            foreach (string allowed in _config.BrowserProcesses)
            {
                if (string.Equals(procName, allowed, StringComparison.OrdinalIgnoreCase))
                {
                    procMatches = true;
                    break;
                }
            }
            if (!procMatches) return false;

            foreach (string keyword in _config.BrowserTitleKeywords)
            {
                if (!string.IsNullOrEmpty(keyword) && title.IndexOf(keyword, StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return true;
                }
            }
            return false;
        }

        private void ForwardRawToOneC(byte[] buffer, int count)
        {
            lock (_portLock)
            {
                if (_virtualPort == null || !_virtualPort.IsOpen)
                {
                    TryOpenVirtualPort();
                }
                if (_virtualPort == null || !_virtualPort.IsOpen)
                {
                    Log("Не удалось передать скан в 1С: виртуальный порт " + _config.VirtualOutPort + " недоступен.");
                    return;
                }
                try
                {
                    _virtualPort.Write(buffer, 0, count);
                    _lastScanText = "Последний скан → 1С (" + DateTime.Now.ToString("HH:mm:ss") + ")";
                    UpdateTrayUi();
                }
                catch (Exception ex)
                {
                    Log("Ошибка записи в виртуальный порт " + _config.VirtualOutPort + ": " + ex.Message);
                    CloseVirtualPort();
                }
            }
        }

        private void FlushBrowserBarcode(StringBuilder buffer)
        {
            string raw = buffer.ToString();
            buffer.Clear();
            string cleaned = CleanBarcode(raw);
            if (cleaned.Length == 0) return;

            NativeWin32.SendBarcodeWithF7(cleaned, _config.KeyDelayMs);
            _lastScanText = "Последний скан → Агрегатор: " + cleaned + " (" + DateTime.Now.ToString("HH:mm:ss") + ")";
            Log("Скан → Агрегатор: " + cleaned);
            UpdateTrayUi();
        }

        private static string CleanBarcode(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return "";
            var sb = new StringBuilder(raw.Length);
            for (int i = 0; i < raw.Length; i++)
            {
                char ch = raw[i];
                if (ch < 0x20 || (ch >= 0x7F && ch <= 0x9F)) continue;
                sb.Append(ch);
            }
            string s = sb.ToString().Trim();
            if (s.Length > 200) s = s.Substring(0, 200);
            return s;
        }

        private void TryOpenScannerPort()
        {
            lock (_portLock)
            {
                if (_scannerPort != null && _scannerPort.IsOpen) return;
                try
                {
                    var sp = new SerialPort(_config.ScannerPort, _config.BaudRate, Parity.None, 8, StopBits.One)
                    {
                        DtrEnable = true,
                        RtsEnable = true,
                        ReadTimeout = 50,
                        WriteTimeout = 500
                    };
                    sp.Open();
                    _scannerPort = sp;
                    _scannerState = "OK";
                    Log("Подключён физический сканер " + _config.ScannerPort);
                }
                catch (Exception ex)
                {
                    _scannerState = "ожидание (" + ShortError(ex.Message) + ")";
                    CloseScannerPort();
                }
                UpdateTrayUi();
            }
        }

        private void TryOpenVirtualPort()
        {
            lock (_portLock)
            {
                if (string.IsNullOrEmpty(_config.VirtualOutPort))
                {
                    _virtualState = "отключён";
                    UpdateTrayUi();
                    return;
                }
                if (_virtualPort != null && _virtualPort.IsOpen) return;
                try
                {
                    var vp = new SerialPort(_config.VirtualOutPort, _config.BaudRate, Parity.None, 8, StopBits.One)
                    {
                        DtrEnable = true,
                        RtsEnable = true,
                        ReadTimeout = 50,
                        WriteTimeout = 500
                    };
                    vp.Open();
                    _virtualPort = vp;
                    _virtualState = "OK";
                    Log("Подключён виртуальный порт " + _config.VirtualOutPort + " (для 1С: " + _config.OneCPortLabel + ")");
                }
                catch (Exception ex)
                {
                    _virtualState = "ожидание (" + ShortError(ex.Message) + ")";
                    CloseVirtualPort();
                }
                UpdateTrayUi();
            }
        }

        private void ClosePorts()
        {
            lock (_portLock)
            {
                CloseScannerPort();
                CloseVirtualPort();
                UpdateTrayUi();
            }
        }

        private void CloseScannerPort()
        {
            if (_scannerPort == null) return;
            try { _scannerPort.Close(); } catch { }
            try { _scannerPort.Dispose(); } catch { }
            _scannerPort = null;
        }

        private void CloseVirtualPort()
        {
            if (_virtualPort == null) return;
            try { _virtualPort.Close(); } catch { }
            try { _virtualPort.Dispose(); } catch { }
            _virtualPort = null;
        }

        private static string ShortError(string msg)
        {
            if (string.IsNullOrEmpty(msg)) return "ошибка";
            msg = msg.Replace("\r", " ").Replace("\n", " ").Trim();
            return msg.Length > 45 ? msg.Substring(0, 45) + "…" : msg;
        }

        private void UpdateTrayUi()
        {
            try
            {
                bool ok = _scannerState == "OK" && (_virtualState == "OK" || string.IsNullOrEmpty(_config.VirtualOutPort));
                string statusLine = "Сканер " + _config.ScannerPort + ": " + _scannerState
                    + " | 1С (" + _config.OneCPortLabel + "←" + _config.VirtualOutPort + "): " + _virtualState;
                string tooltip = ok
                    ? "COM-роутер: " + _config.ScannerPort + " → Агрегатор / 1С(" + _config.OneCPortLabel + ")"
                    : "COM-роутер: " + _config.ScannerPort + " (" + _scannerState + ")";
                if (tooltip.Length > 63) tooltip = tooltip.Substring(0, 63);

                if (_trayIcon.ContextMenuStrip != null && _trayIcon.ContextMenuStrip.InvokeRequired)
                {
                    _trayIcon.ContextMenuStrip.BeginInvoke((Action)(() =>
                    {
                        _statusItem.Text = statusLine;
                        _lastScanItem.Text = _lastScanText;
                        _trayIcon.Icon = ok ? _iconOk : _iconWarn;
                        _trayIcon.Text = tooltip;
                    }));
                }
                else
                {
                    _statusItem.Text = statusLine;
                    _lastScanItem.Text = _lastScanText;
                    _trayIcon.Icon = ok ? _iconOk : _iconWarn;
                    _trayIcon.Text = tooltip;
                }
            }
            catch
            {
                // Ignore UI shutdown races.
            }
        }

        private void Log(string message)
        {
            lock (_logLock)
            {
                try
                {
                    string line = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + message + Environment.NewLine;
                    File.AppendAllText(_logPath, line, Encoding.UTF8);
                }
                catch
                {
                    // Ignore logging errors.
                }
            }
        }

        private static Icon CreateStatusIcon(Color color)
        {
            using (var bmp = new Bitmap(16, 16))
            using (var g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                g.Clear(Color.Transparent);
                using (var bg = new SolidBrush(color))
                {
                    g.FillEllipse(bg, 1, 1, 14, 14);
                }
                using (var pen = new Pen(Color.White, 1.5f))
                {
                    g.DrawLine(pen, 5, 5, 5, 11);
                    g.DrawLine(pen, 8, 5, 8, 11);
                    g.DrawLine(pen, 11, 5, 11, 11);
                }
                IntPtr hIcon = bmp.GetHicon();
                try
                {
                    return (Icon)Icon.FromHandle(hIcon).Clone();
                }
                finally
                {
                    NativeWin32.DestroyIcon(hIcon);
                }
            }
        }

        protected override void ExitThreadCore()
        {
            Log("Остановка COM-роутера.");
            _stopEvent.Set();
            ClosePorts();
            try
            {
                if (_workerThread != null && _workerThread.IsAlive)
                {
                    _workerThread.Join(1000);
                }
            }
            catch { }
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
            _iconOk.Dispose();
            _iconWarn.Dispose();
            base.ExitThreadCore();
        }
    }

    internal static class Program
    {
        [STAThread]
        private static void Main()
        {
            bool createdNew;
            using (var mutex = new Mutex(true, "Local\\AggregatorComScannerRouter_SingleInstance", out createdNew))
            {
                if (!createdNew) return;
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                string appDir = Path.GetDirectoryName(Application.ExecutablePath) ?? Environment.CurrentDirectory;
                Application.Run(new TrayAppContext(appDir));
            }
        }
    }
}
