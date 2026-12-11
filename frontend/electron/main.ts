import { app, BrowserWindow, ipcMain } from "electron";
import { ChildProcess, spawn } from "child_process";
import * as fs from "fs";
import * as http from "http";
import * as path from "path";

let mainWindow: BrowserWindow | null = null;
let backendProcess: ChildProcess | null = null;
const BACKEND_PORT = 8000;

app.commandLine.appendSwitch("no-sandbox");

function getSettingsPath(): string {
  return path.join(app.getPath("userData"), "crypto-ai-trader-settings.json");
}

function readStoredSettings(): Record<string, unknown> {
  try {
    const file = getSettingsPath();
    if (fs.existsSync(file)) {
      return JSON.parse(fs.readFileSync(file, "utf-8")) as Record<string, unknown>;
    }
  } catch {
    // ignore corrupt settings
  }
  return {};
}

function writeStoredSettings(data: Record<string, unknown>): void {
  const file = getSettingsPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf-8");
}

function resolveBackendDir(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "backend");
  }
  return path.resolve(__dirname, "..", "..", "backend");
}

function resolvePythonExecutable(backendDir: string): string {
  const candidates = [
    path.join(backendDir, ".venv", "bin", "python"),
    path.join(backendDir, ".venv", "bin", "python3"),
    "/opt/homebrew/bin/python3.11",
    "python3",
  ];
  for (const candidate of candidates) {
    if (candidate === "python3" || fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return "python3";
}

function waitForBackendHealth(timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  return new Promise((resolve) => {
    const check = () => {
      const req = http.get(`http://127.0.0.1:${BACKEND_PORT}/api/health`, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
          return;
        }
        retry();
      });
      req.on("error", retry);
      req.setTimeout(1000, () => {
        req.destroy();
        retry();
      });
    };

    const retry = () => {
      if (Date.now() - start >= timeoutMs) {
        resolve();
        return;
      }
      setTimeout(check, 400);
    };

    check();
  });
}

function startBackend(): void {
  if (backendProcess) return;
  const backendDir = resolveBackendDir();
  const pythonBin = resolvePythonExecutable(backendDir);
  const bundledSitePackages = path.join(backendDir, "site-packages");
  const extraPythonPath = fs.existsSync(bundledSitePackages)
    ? [bundledSitePackages, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter)
    : process.env.PYTHONPATH;

  backendProcess = spawn(
    pythonBin,
    ["-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", String(BACKEND_PORT)],
    {
      cwd: backendDir,
      stdio: "pipe",
      env: {
        ...process.env,
        ...(extraPythonPath ? { PYTHONPATH: extraPythonPath } : {}),
        PYTHONDONTWRITEBYTECODE: "1",
        CRYPTO_AI_DATA_DIR: app.getPath("userData"),
      },
    }
  );

  backendProcess.on("exit", () => {
    backendProcess = null;
  });
}

function stopBackend(): void {
  if (!backendProcess) return;
  const proc = backendProcess;
  backendProcess = null;
  try {
    proc.kill("SIGTERM");
    setTimeout(() => {
      if (!proc.killed) {
        proc.kill("SIGKILL");
      }
    }, 1500);
  } catch {
    // ignore
  }
}

async function createWindow(): Promise<void> {
  startBackend();
  await waitForBackendHealth(12000);

  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1180,
    minHeight: 740,
    backgroundColor: "#0b0f19",
    titleBarStyle: "hiddenInset",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (!app.isPackaged && process.env.VITE_DEV_SERVER_URL) {
    await mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    const indexHtml = path.resolve(__dirname, "..", "dist", "index.html");
    await mainWindow.loadFile(indexHtml);
  }

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

ipcMain.handle("settings:get", () => {
  return readStoredSettings();
});

ipcMain.handle("settings:save", (_event, nextSettings: Record<string, unknown>) => {
  const merged = { ...readStoredSettings(), ...nextSettings };
  writeStoredSettings(merged);
  return merged;
});

ipcMain.handle("app:get-backend-url", () => {
  return `http://127.0.0.1:${BACKEND_PORT}`;
});

app.whenReady().then(() => {
  void createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

app.on("before-quit", () => {
  stopBackend();
});

app.on("window-all-closed", () => {
  stopBackend();
  if (process.platform !== "darwin") {
    app.quit();
  }
});
