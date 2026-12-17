/* Desktop shell: serves the Vite build over app:// and opens the game window.
 * app:// (not file://) gives the page a real origin, so module workers, fetch and
 * IndexedDB saves work and stay in the same place between runs.
 * NF_SMOKE=1 runs a headless check (start screen → new match → days pass) and exits. */
'use strict';
const { app, BrowserWindow, Menu, net, protocol, shell } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', 'dist');
const SMOKE = process.env.NF_SMOKE === '1';

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

let win = null;

// self-tests keep their saves away from the player's
if (SMOKE) app.setPath('userData', path.join(app.getPath('temp'), 'NeonFracture-smoke'));

if (!SMOKE && !app.requestSingleInstanceLock()) app.quit();

function serve() {
  protocol.handle('app', (req) => {
    const { pathname } = new URL(req.url);
    const rel = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
    const file = path.normalize(path.join(ROOT, rel));
    // never serve anything outside the build folder
    if (!file.startsWith(ROOT)) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

async function smoke() {
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const errors = [];
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error') errors.push(e.message);
  });
  try {
    await wait(2500);
    const title = await js(`document.querySelector('.brand-zh')?.textContent ?? ''`);
    await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '征服').click()`);
    await wait(300);
    await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '开始').click()`);
    await wait(5000);
    const date0 = await js(`document.querySelector('.topbar, .top-bar')?.innerText ?? document.body.innerText.slice(0, 200)`);
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit5' })); window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }))`);
    await wait(4000);
    const date1 = await js(`document.querySelector('.topbar, .top-bar')?.innerText ?? document.body.innerText.slice(0, 200)`);
    const canvas = await js(`!!document.querySelector('.map-host canvas')`);
    if (process.env.NF_SMOKE_SHOT) require('fs').writeFileSync(process.env.NF_SMOKE_SHOT, (await win.webContents.capturePage()).toPNG());
    // quick save and read the list back
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'F5' }))`);
    await wait(1500);
    const saves = await js(`new Promise((res) => { const r = indexedDB.open('neon-fracture'); r.onsuccess = () => { const q = r.result.transaction('meta').objectStore('meta').getAll(); q.onsuccess = () => res(q.result.map((m) => m.name)); }; r.onerror = () => res('error'); })`);
    const ok = title === '霓虹裂土' && canvas && date0 !== date1 && Array.isArray(saves) && saves.includes('快速存档') && !errors.length;
    report({ ok, title, canvas, advanced: date0 !== date1, saves, errors, userData: app.getPath('userData') });
  } catch (e) {
    report({ ok: false, error: String(e), errors });
  }
}

/** Smoke result to stdout, and to NF_SMOKE_OUT (the portable launcher does not pass stdout on). */
function report(r) {
  const line = JSON.stringify(r);
  console.log(line);
  if (process.env.NF_SMOKE_OUT) require('fs').writeFileSync(process.env.NF_SMOKE_OUT, line);
  app.exit(r.ok ? 0 : 1);
}

async function createWindow() {
  serve();
  win = new BrowserWindow({
    width: 1600, height: 960, minWidth: 1100, minHeight: 680,
    backgroundColor: '#04070d', title: '霓虹裂土 · NEON FRACTURE',
    icon: path.join(__dirname, 'icon.png'), autoHideMenuBar: true, show: !SMOKE || !!process.env.NF_SMOKE_SHOT,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  Menu.setApplicationMenu(null);
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      e.preventDefault();
    }
    if (input.key === 'F12' && input.control && input.shift) win.webContents.toggleDevTools();
  });
  await win.loadURL('app://game/');
  if (SMOKE) smoke();
}

app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
