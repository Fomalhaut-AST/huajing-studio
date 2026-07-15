"use strict";

const { app, BrowserWindow } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");

const APP_ID = "com.figurecreate.desktop";
const APP_DATA_DIR = path.join(app.getPath("appData"), "FigureCreate");
const CONFIG_PATH = path.join(APP_DATA_DIR, "config.local.json");
const DATA_PATH = path.join(APP_DATA_DIR, "data");
const SOURCE_ROOT = path.resolve(__dirname, "..");
const SMOKE_TEST = process.argv.includes("--smoke-test");

app.setPath("userData", APP_DATA_DIR);
app.setAppUserModelId(APP_ID);
process.env.IMAGE_STUDIO_CONFIG = CONFIG_PATH;
process.env.IMAGE_STUDIO_DATA_DIR = DATA_PATH;

let localServer;
let mainWindow;
let localOrigin = "";

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

async function firstExisting(candidates) {
  for (const candidate of candidates) {
    if (await exists(candidate)) return candidate;
  }
  return "";
}

async function directoryIsEmpty(directory) {
  try {
    return (await fs.readdir(directory)).length === 0;
  } catch (error) {
    if (error.code === "ENOENT") return true;
    throw error;
  }
}

function migrationRoots() {
  const executableDirectory = path.dirname(process.execPath);
  return [...new Set([
    SOURCE_ROOT,
    executableDirectory,
    path.resolve(executableDirectory, ".."),
  ])];
}

async function migrateExistingData() {
  await fs.mkdir(APP_DATA_DIR, { recursive: true });
  if (!(await exists(CONFIG_PATH))) {
    const sourceConfig = await firstExisting(
      migrationRoots().map((root) => path.join(root, "config.local.json")),
    );
    if (sourceConfig) await fs.copyFile(sourceConfig, CONFIG_PATH);
  }

  if (await directoryIsEmpty(DATA_PATH)) {
    const sourceData = await firstExisting(
      migrationRoots().map((root) => path.join(root, "data")),
    );
    if (sourceData && path.resolve(sourceData) !== path.resolve(DATA_PATH)) {
      await fs.cp(sourceData, DATA_PATH, { recursive: true, force: false });
    }
  }
  await fs.mkdir(path.join(DATA_PATH, "generated"), { recursive: true });
}

async function startLocalServer() {
  const { createServer, prepareRuntimeStorage } = require("../server");
  await prepareRuntimeStorage();
  localServer = createServer();
  await new Promise((resolve, reject) => {
    localServer.once("error", reject);
    localServer.listen(0, "127.0.0.1", resolve);
  });
  const address = localServer.address();
  localOrigin = `http://127.0.0.1:${address.port}`;
}

function iconPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "icon.ico")
    : path.join(SOURCE_ROOT, "build", "icon.ico");
}

async function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 760,
    minHeight: 620,
    show: false,
    backgroundColor: "#f4f5f6",
    title: "画境",
    icon: iconPath(),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  mainWindow.setMenu(null);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(`${localOrigin}/`)) event.preventDefault();
  });
  await mainWindow.loadURL(localOrigin);

  if (SMOKE_TEST) {
    const deadline = Date.now() + 10000;
    let state;
    do {
      state = await mainWindow.webContents.executeJavaScript(`({
        title: document.title,
        model: document.querySelector('#modelLabel')?.textContent || '',
        status: document.querySelector('#connectionText')?.textContent || ''
      })`);
      if (state.status && state.status !== "正在检查") break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    } while (Date.now() < deadline);
    if (!state.title || state.model !== "gpt-image-2") {
      throw new Error(`Desktop smoke test failed: ${JSON.stringify(state)}`);
    }
    console.log(`ELECTRON_SMOKE_OK ${JSON.stringify(state)}`);
    app.exit(0);
    return;
  }

  mainWindow.show();
}

async function bootstrap() {
  await migrateExistingData();
  await startLocalServer();
  await createMainWindow();
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  app.whenReady().then(bootstrap).catch((error) => {
    console.error(error);
    app.exit(1);
  });
}

app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => {
  if (localServer) localServer.close();
});
