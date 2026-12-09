import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("electronAPI", {
  getSettings: () => ipcRenderer.invoke("settings:get"),
  saveSettings: (settings: Record<string, unknown>) =>
    ipcRenderer.invoke("settings:save", settings),
  getBackendUrl: () => ipcRenderer.invoke("app:get-backend-url"),
});
