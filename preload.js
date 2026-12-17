const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('AppForge', {
  platform: 'windows',
  vibrate: () => {},
  toast: (msg) => { try { new Notification("AppForge Studio 60", { body: String(msg || '') }); } catch (e) {} },
  share: (txt) => { ipcRenderer.send('af-copy', String(txt || '')); },
  openPrivacyPolicy: () => { ipcRenderer.send('af-open-privacy'); }
});
contextBridge.exposeInMainWorld('DroidForge', {
  platform: 'windows',
  vibrate: () => {},
  toast: (msg) => { try { new Notification("AppForge Studio 60", { body: String(msg || '') }); } catch (e) {} },
  share: (txt) => { ipcRenderer.send('af-copy', String(txt || '')); },
  openPrivacyPolicy: () => { ipcRenderer.send('af-open-privacy'); }
});
