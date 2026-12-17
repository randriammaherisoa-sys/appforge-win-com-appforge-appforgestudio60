const { app, BrowserWindow, Menu, shell, ipcMain, clipboard } = require('electron');
const path = require('path');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  let mainWindow = null;
  function createWindow() {
    Menu.setApplicationMenu(null);
    mainWindow = new BrowserWindow({
      width: 1200,
      height: 800,
      minWidth: 360,
      minHeight: 480,
      resizable: true,
      fullscreen: false,
      backgroundColor: '#0f172a',
      icon: path.join(__dirname, 'build', 'icon.ico'),
      title: "AppForge Studio 60",
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    });
    win.loadFile(path.join(__dirname, 'www', 'index.html'));
    mainWindow.webContents.on('did-fail-load', () => {
      mainWindow.loadFile(path.join(__dirname, 'www', 'offline.html'));
    });
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      shell.openExternal(url);
      return { action: 'deny' };
    });
  }

  ipcMain.on('af-copy', (_, txt) => { try { clipboard.writeText(String(txt || '')); } catch (e) {} });
  ipcMain.on('af-open-privacy', () => {
    const pWin = new BrowserWindow({ width: 780, height: 680, title: 'Politique de Confidentialité' });
    pWin.setMenu(null);
    pWin.loadFile(path.join(__dirname, 'www', 'privacy-policy.html'));
  });

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
