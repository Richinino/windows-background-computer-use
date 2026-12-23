// Smallest Electron window around the test page. electron.exe electron.cjs PROFILE URL (the address last: Electron refuses arguments after one)
const { app, BrowserWindow } = require('electron');
const [profile, url] = process.argv.slice(-2);
app.setPath('userData', profile);
app.whenReady().then(() => { const w = new BrowserWindow({ width: 1000, height: 800, x: 60, y: 60, show: false }); w.once('ready-to-show', () => w.showInactive()); w.loadURL(url); });
app.on('window-all-closed', () => app.quit());
