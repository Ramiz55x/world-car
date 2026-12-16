const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("carworld", {
  isElectron: true,
  onUpdate: (cb) => ipcRenderer.on("update", (_e, s) => cb(s)),
  checkUpdate: () => ipcRenderer.invoke("update:check"),
  applyUpdate: () => ipcRenderer.invoke("update:apply"),
});
