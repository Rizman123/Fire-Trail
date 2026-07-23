const { app, BrowserWindow, screen, Tray, Menu, nativeImage, globalShortcut, ipcMain, dialog } = require('electron')
const path = require('path')
const fs   = require('fs')
const { spawn } = require('child_process')

let win, uiWin, tray
let paused   = false
let configPath, settingsPath, prefsPath
let colors = { tip: '#ffffff', mid: '#ff9500', base: '#ff1e00' }
let settings = { type: 'fire', size: 1, density: 1, spread: 0, opacity: 1, length: 1, rise: 1 }
let prefs = null
let winReady = false
let defaultCursorPts = null
let savedCursorPts   = null
let cursorShapePath
let cursorScheme     = {}
let cursorSchemePath
let miscPath
let misc = { hotkey: 'Control+Alt+F', burstEnabled: true }
let currentHotkey = 'Control+Alt+F'
let burstSettingsPath
const BURST_DEFAULTS = {
  fireRadius:1, fireCount:1, fireSize:1, fireFade:1, fireOpacity:1,
  plasmaRadius:1, plasmaCount:1, plasmaSize:1, plasmaFade:1, plasmaOpacity:1,
  lightRadius:1, lightArms:6, lightAmp:1, lightHold:1, lightOpacity:1,
  iceRadius:1, iceRings:5, iceWallH:1, iceGap:7, iceOpacity:1,
  snowRadius:1, snowCount:1, snowSize:1, snowFade:1, snowOpacity:1,
  galaxyRadius:1, galaxyCount:1, galaxySize:1, galaxyFade:1, galaxyOpacity:1,
  bloodRadius:1, bloodCount:1, bloodSize:1, bloodFade:1, bloodOpacity:1,
  confettiRadius:1, confettiCount:1, confettiSize:1, confettiFade:1, confettiOpacity:1,
}
let burstSettings = Object.assign({}, BURST_DEFAULTS)

function getState() {
  return {
    paused,
    startWithWindows: app.getLoginItemSettings().openAtLogin
  }
}

function broadcastState() {
  if (uiWin && !uiWin.isDestroyed()) {
    uiWin.webContents.send('state-changed', getState())
  }
}

function setPaused(state) {
  paused = state
  if (paused) {
    if (winReady) win.webContents.send('fire-pause')
    setTimeout(() => win.hide(), 50)
  } else {
    win.show()
    win.setAlwaysOnTop(true, 'screen-saver')
    if (winReady) win.webContents.send('fire-resume')
  }

  const tooltip = paused
    ? 'Fire Trail  [PAUSED]  -  Ctrl+Alt+F to resume'
    : 'Fire Trail  [ON]  -  double-click to open settings'

  tray.setToolTip(tooltip)
  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: paused ? 'Resume  (Ctrl+Alt+F)' : 'Pause  (Ctrl+Alt+F)',
      click: () => setPaused(!paused)
    },
    { label: 'Settings', click: () => openUI() },
    { type: 'separator' },
    { label: 'Quit Fire Trail', click: () => app.quit() }
  ]))

  broadcastState()
}

function openUI() {
  if (uiWin && !uiWin.isDestroyed()) {
    uiWin.focus()
    return
  }

  uiWin = new BrowserWindow({
    width: 340,
    height: 540,
    resizable: false,
    maximizable: false,
    frame: false,
    titleBarStyle: 'hidden',
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    backgroundColor: '#111111',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  })

  uiWin.setAlwaysOnTop(true, 'screen-saver', 1)
  uiWin.on('blur', () => { if (uiWin && !uiWin.isDestroyed()) uiWin.setAlwaysOnTop(true, 'screen-saver', 1) })
  uiWin.loadFile(path.join(__dirname, 'ui.html'))
  uiWin.once('ready-to-show', () => {
    const { width: sw, height: sh } = screen.getPrimaryDisplay().workAreaSize
    uiWin.setPosition(sw - 360, Math.max(10, sh - 550))
    uiWin.show()
  })

  uiWin.on('closed', () => { uiWin = null })
}

ipcMain.handle('get-state', () => getState())

ipcMain.handle('set-paused', (_, value) => {
  setPaused(value)
  return getState()
})

ipcMain.handle('set-startup', (_, value) => {
  app.setLoginItemSettings({ openAtLogin: value })
  return getState()
})

ipcMain.on('close-ui', () => {
  if (uiWin && !uiWin.isDestroyed()) uiWin.close()
})

ipcMain.on('quit-app', () => app.quit())

ipcMain.handle('get-colors', () => colors)

ipcMain.on('set-colors', (_, c) => {
  colors = c
  try { fs.writeFileSync(configPath, JSON.stringify(colors)) } catch {}
  if (winReady && !win.isDestroyed()) win.webContents.send('colors-update', colors)
})

ipcMain.handle('get-settings', () => settings)

ipcMain.on('set-settings', (_, s) => {
  settings = s
  try { fs.writeFileSync(settingsPath, JSON.stringify(settings)) } catch {}
  if (winReady && !win.isDestroyed()) win.webContents.send('settings-update', settings)
})

ipcMain.handle('get-prefs', () => prefs)

ipcMain.on('set-prefs', (_, p) => {
  prefs = p
  try { fs.writeFileSync(prefsPath, JSON.stringify(p)) } catch {}
})

ipcMain.on('refresh-fire', () => {
  app.relaunch()
  app.quit()
})

ipcMain.handle('get-misc', () => misc)

ipcMain.on('save-misc', (_, patch) => {
  Object.assign(misc, patch)
  try { fs.writeFileSync(miscPath, JSON.stringify(misc)) } catch {}
})

ipcMain.on('set-burst-enabled', (_, v) => {
  misc.burstEnabled = v
  if (win && !win.isDestroyed() && winReady)
    win.webContents.send('set-burst-enabled', v)
})

ipcMain.handle('set-hotkey', (_, combo) => {
  try {
    globalShortcut.unregister(currentHotkey)
    const ok = globalShortcut.register(combo, () => setPaused(!paused))
    if (ok) {
      currentHotkey = combo
      misc.hotkey = combo
      try { fs.writeFileSync(miscPath, JSON.stringify(misc)) } catch {}
      return true
    } else {
      // re-register the old one
      globalShortcut.register(currentHotkey, () => setPaused(!paused))
      return false
    }
  } catch {
    try { globalShortcut.register(currentHotkey, () => setPaused(!paused)) } catch {}
    return false
  }
})

ipcMain.handle('export-presets', async (_, prefsData) => {
  if (!uiWin || uiWin.isDestroyed()) return { error: 'no ui' }
  const { canceled, filePath } = await dialog.showSaveDialog(uiWin, {
    title: 'Export Presets',
    defaultPath: 'firetrail-presets.json',
    filters: [{ name: 'JSON', extensions: ['json'] }]
  })
  if (canceled || !filePath) return { canceled: true }
  try { fs.writeFileSync(filePath, JSON.stringify(prefsData, null, 2)); return { ok: true } }
  catch (e) { return { error: e.message } }
})

ipcMain.handle('import-presets', async () => {
  if (!uiWin || uiWin.isDestroyed()) return { error: 'no ui' }
  const { canceled, filePaths } = await dialog.showOpenDialog(uiWin, {
    title: 'Import Presets',
    filters: [{ name: 'JSON', extensions: ['json'] }],
    properties: ['openFile']
  })
  if (canceled || !filePaths.length) return { canceled: true }
  try { return { ok: true, data: JSON.parse(fs.readFileSync(filePaths[0], 'utf8')) } }
  catch (e) { return { error: e.message } }
})

ipcMain.on('set-perf', (_, p) => {
  if (win && !win.isDestroyed() && winReady) win.webContents.send('perf-update', p)
})

ipcMain.handle('get-burst-settings', () => burstSettings)

ipcMain.on('set-burst-settings', (_, s) => {
  burstSettings = Object.assign({}, BURST_DEFAULTS, s)
  try { fs.writeFileSync(burstSettingsPath, JSON.stringify(burstSettings)) } catch {}
  if (win && !win.isDestroyed() && winReady)
    win.webContents.send('burst-settings-update', burstSettings)
})

ipcMain.on('set-cursor-shape', (_, pts) => {
  savedCursorPts = pts
  try { fs.writeFileSync(cursorShapePath, JSON.stringify(pts)) } catch {}
  if (win && !win.isDestroyed() && winReady)
    win.webContents.send('cursor-shape', pts)
})

ipcMain.handle('get-default-cursor',  () => defaultCursorPts)
ipcMain.handle('get-saved-cursor',    () => savedCursorPts)
ipcMain.handle('get-cursor-scheme',   () => cursorScheme)

ipcMain.on('set-cursor-slot', (_, { type, pts }) => {
  cursorScheme[type] = pts
  try { fs.writeFileSync(cursorSchemePath, JSON.stringify(cursorScheme)) } catch {}
})

ipcMain.on('clear-cursor-slot', (_, type) => {
  delete cursorScheme[type]
  try { fs.writeFileSync(cursorSchemePath, JSON.stringify(cursorScheme)) } catch {}
})

ipcMain.on('clear-all-cursor-slots', () => {
  cursorScheme = {}
  try { fs.writeFileSync(cursorSchemePath, JSON.stringify(cursorScheme)) } catch {}
})

ipcMain.handle('get-windows-cursor-size', () => {
  try {
    const { execSync } = require('child_process')
    const out = execSync('reg query "HKCU\\Control Panel\\Cursors" /v CursorBaseSize', { encoding: 'utf8', timeout: 2000 })
    const m = out.match(/REG_DWORD\s+0x([0-9a-f]+)/i)
    if (m) return Math.round(parseInt(m[1], 16)) / 32
  } catch {}
  return null
})

ipcMain.handle('auto-detect-cursor-scheme', () => {
  const { execSync } = require('child_process')
  const regMap = {
    Arrow: 'arrow', Help: 'help', AppStarting: 'appstarting', Wait: 'wait',
    Crosshair: 'cross', IBeam: 'ibeam', NWPen: 'pen', No: 'no',
    SizeNS: 'sizens', SizeWE: 'sizewe', SizeNWSE: 'sizenwse', SizeNESW: 'sizenesw',
    SizeAll: 'sizeall', UpArrow: 'uparrow', Hand: 'hand', Pin: 'pin', Person: 'person'
  }
  const fallbacks = {
    ibeam: 'beam_r.cur'
  }
  const cursorsDir = process.env.SystemRoot
    ? path.join(process.env.SystemRoot, 'Cursors') : 'C:\\Windows\\Cursors'

  function expandEnv(s) {
    return s.replace(/%([^%]+)%/g, (_, n) => process.env[n] || _)
  }

  function loadPts(filePath) {
    try {
      const buf = fs.readFileSync(filePath)
      const ext = path.extname(filePath).toLowerCase()
      const curBuf = ext === '.ani' ? extractFirstCurFromAni(buf) : buf
      const r = parseCurBuffer(curBuf)
      if (r && r.pts && r.pts.length) return normalizePts(r.pts, 14)
    } catch {}
    return null
  }

  const detected = {}
  for (const [regKey, type] of Object.entries(regMap)) {
    let filePath = null
    try {
      const out = execSync(
        `reg query "HKCU\\Control Panel\\Cursors" /v "${regKey}"`,
        { encoding: 'utf8', timeout: 3000 }
      )
      const m = out.match(/REG_(?:SZ|EXPAND_SZ)\s+(.+)/)
      if (m) {
        const p = expandEnv(m[1].trim())
        if (p && fs.existsSync(p)) filePath = p
      }
    } catch {}
    if (!filePath && fallbacks[type]) {
      const fb = path.join(cursorsDir, fallbacks[type])
      if (fs.existsSync(fb)) filePath = fb
    }
    if (filePath) {
      const pts = loadPts(filePath)
      if (pts) detected[type] = pts
    }
  }
  return detected
})

ipcMain.handle('open-cursor-dialog', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(uiWin, {
    title: 'Select Cursor File',
    filters: [{ name: 'Cursor Files', extensions: ['cur', 'ani'] }],
    properties: ['openFile']
  })
  if (canceled || !filePaths.length) return null
  const filePath = filePaths[0]
  try {
    const buf = fs.readFileSync(filePath)
    const ext = path.extname(filePath).toLowerCase()
    const curBuf = ext === '.ani' ? extractFirstCurFromAni(buf) : buf
    const result = parseCurBuffer(curBuf)
    result.fileName = path.basename(filePath)
    if (result.pts) result.pts = normalizePts(result.pts, 14)
    return result
  } catch (e) {
    return { error: e.message }
  }
})

function normalizePts(pts, targetMax) {
  if (!pts.length) return pts
  const xs = pts.map(p => p.dx), ys = pts.map(p => p.dy)
  const range = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
  if (range <= targetMax) return pts
  const sc = targetMax / range
  return pts.map(p => ({ dx: Math.round(p.dx * sc), dy: Math.round(p.dy * sc) }))
}

function extractFirstCurFromAni(buf) {
  let i = 12
  while (i < buf.length - 8) {
    const id = buf.toString('ascii', i, i + 4)
    const sz = buf.readUInt32LE(i + 4)
    if (id === 'LIST' && buf.toString('ascii', i + 8, i + 12) === 'fram') {
      let j = i + 12
      while (j < i + 8 + sz - 8) {
        const id2 = buf.toString('ascii', j, j + 4)
        const sz2 = buf.readUInt32LE(j + 4)
        if (id2 === 'icon') return buf.slice(j + 8, j + 8 + sz2)
        j += 8 + sz2 + (sz2 & 1)
      }
    }
    i += 8 + sz + (sz & 1)
  }
  return buf
}

function parseCurBuffer(buf) {
  if (buf.length < 6) return { error: 'File too small' }
  const count = buf.readUInt16LE(4)
  let best = null
  for (let i = 0; i < count; i++) {
    const base = 6 + i * 16
    const w  = buf[base] || 256
    const h  = buf[base + 1] || 256
    const hx = buf.readUInt16LE(base + 4)
    const hy = buf.readUInt16LE(base + 6)
    const sz = buf.readUInt32LE(base + 8)
    const off= buf.readUInt32LE(base + 12)
    if (!best || w * h > best.w * best.h) best = { w, h, hx, hy, sz, off }
  }
  if (!best) return { error: 'No images found' }
  const img = buf.slice(best.off, best.off + best.sz)
  // PNG cursor
  if (img[0] === 0x89 && img[1] === 0x50)
    return { type: 'png', data: img.toString('base64'), hx: best.hx, hy: best.hy, w: best.w, h: best.h }
  // DIB cursor
  return parseDIB(img, best.hx, best.hy, best.w, best.h)
}

function parseDIB(buf, hx, hy, nomW, nomH) {
  if (buf.length < 40) return { error: 'DIB too small' }
  const biWidth    = buf.readInt32LE(4)
  const biHeight   = Math.abs(buf.readInt32LE(8))
  const biBitCount = buf.readUInt16LE(14)
  const biClrUsed  = buf.readUInt32LE(32)
  const actualH    = biHeight / 2   // top half XOR mask, bottom half AND mask
  const actualW    = biWidth
  const palSize    = biBitCount <= 8 ? (biClrUsed || (1 << biBitCount)) : 0
  const pixOff     = 40 + palSize * 4
  const pts = []
  if (biBitCount === 32) {
    const row = actualW * 4
    for (let y = 0; y < actualH; y++)
      for (let x = 0; x < actualW; x++)
        if (buf[pixOff + (actualH - 1 - y) * row + x * 4 + 3] > 64)
          pts.push({ dx: x - hx, dy: y - hy })
  } else {
    // Use AND mask (second half) — AND=0 means opaque
    const xorRow = Math.ceil(actualW * Math.max(1, biBitCount) / 32) * 4
    const andRow = Math.ceil(actualW / 32) * 4
    const andOff = pixOff + xorRow * actualH
    for (let y = 0; y < actualH; y++)
      for (let x = 0; x < actualW; x++) {
        const by = andOff + (actualH - 1 - y) * andRow + Math.floor(x / 8)
        if (by < buf.length && !((buf[by] >> (7 - x % 8)) & 1))
          pts.push({ dx: x - hx, dy: y - hy })
      }
  }
  return { type: 'pts', pts, w: actualW, h: actualH }
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)

  // Load Windows default cursor as spawn shape, normalized to on-screen size (~14px)
  try {
    const aeroBuf = fs.readFileSync('C:\\Windows\\Cursors\\aero_arrow.cur')
    const parsed = parseCurBuffer(aeroBuf)
    if (parsed && parsed.pts && parsed.pts.length)
      defaultCursorPts = normalizePts(parsed.pts, 14)
  } catch {}

  miscPath = path.join(app.getPath('userData'), 'firetrail-misc.json')
  try { Object.assign(misc, JSON.parse(fs.readFileSync(miscPath, 'utf8'))) } catch {}
  currentHotkey = misc.hotkey || 'Control+Alt+F'

  burstSettingsPath = path.join(app.getPath('userData'), 'firetrail-burst.json')
  try { burstSettings = Object.assign({}, BURST_DEFAULTS, JSON.parse(fs.readFileSync(burstSettingsPath, 'utf8'))) } catch {}

  cursorShapePath  = path.join(app.getPath('userData'), 'firetrail-cursor.json')
  try { savedCursorPts = JSON.parse(fs.readFileSync(cursorShapePath, 'utf8')) } catch {}
  cursorSchemePath = path.join(app.getPath('userData'), 'firetrail-cursor-scheme.json')
  try { cursorScheme = JSON.parse(fs.readFileSync(cursorSchemePath, 'utf8')) } catch {}

  configPath = path.join(app.getPath('userData'), 'firetrail-colors.json')
  try { colors = JSON.parse(fs.readFileSync(configPath, 'utf8')) } catch {}
  settingsPath = path.join(app.getPath('userData'), 'firetrail-settings.json')
  try { settings = Object.assign(settings, JSON.parse(fs.readFileSync(settingsPath, 'utf8'))) } catch {}
  prefsPath = path.join(app.getPath('userData'), 'firetrail-prefs.json')
  try { prefs = JSON.parse(fs.readFileSync(prefsPath, 'utf8')) } catch {}

  const { width, height } = screen.getPrimaryDisplay().bounds
  const BAR_H = 30

  win = new BrowserWindow({
    width: width, height: height + BAR_H, x: 0, y: -BAR_H,
    frame: false,
    autoHideMenuBar: true,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    roundedCorners: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  })

  win.setBounds({ x: 0, y: -BAR_H, width, height: height + BAR_H })
  win.setAlwaysOnTop(true, 'screen-saver', 1)
  win.setIgnoreMouseEvents(true, { forward: true })
  win.loadFile(path.join(__dirname, 'index.html'))
  win.on('blur', () => { if (!paused) win.setAlwaysOnTop(true, 'screen-saver', 1) })

  // Re-assert topmost + passthrough every 200 ms — games can reset window flags
  setInterval(() => {
    if (win.isDestroyed()) return
    if (!paused) win.setAlwaysOnTop(true, 'screen-saver', 1)
    win.setIgnoreMouseEvents(true, { forward: true })
  }, 200)

  win.webContents.on('did-finish-load', () => {
    winReady = true
    win.webContents.send('colors-update', colors)
    win.webContents.send('settings-update', settings)
    const cursorToSend = cursorScheme['arrow'] || savedCursorPts || defaultCursorPts
    if (cursorToSend) win.webContents.send('cursor-shape', cursorToSend)
    win.webContents.send('set-burst-enabled', misc.burstEnabled !== false)
    win.webContents.send('burst-settings-update', burstSettings)
  })

  let _lastPx = -1, _lastPy = -1
  setInterval(() => {
    if (win.isDestroyed()) return
    if (!paused && winReady) {
      const pt = screen.getCursorScreenPoint()
      if (pt.x !== _lastPx || pt.y !== _lastPy) {
        _lastPx = pt.x; _lastPy = pt.y
        win.webContents.send('cursor-pos', pt.x, pt.y + BAR_H)
      }
    }
  }, 8)

  globalShortcut.register(currentHotkey, () => setPaused(!paused))

  // Screenshot hotkey: Ctrl+Shift+P — captures full screen including trail + cursor
  globalShortcut.register('CommandOrControl+Shift+P', async () => {
    try {
      const { desktopCapturer } = require('electron')
      const bounds  = screen.getPrimaryDisplay().bounds
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: bounds })
      if (!sources.length) return
      const img  = sources[0].thumbnail
      const ts   = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      const dest = path.join(app.getPath('pictures'), `FireTrail-${ts}.png`)
      fs.writeFileSync(dest, img.toPNG())
      win.webContents.send('screenshot-flash')   // brief visual confirmation
    } catch (e) { /* ignore */ }
  })

  // Global mouse click detector — DOM clicks don't fire on transparent overlay
  const clickScript = `
Add-Type -TypeDefinition '
using System; using System.Runtime.InteropServices;
public class InputHelper {
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int k);
    [DllImport("user32.dll")] public static extern bool GetCursorInfo(ref CURSORINFO pci);
    [DllImport("user32.dll")] public static extern IntPtr LoadCursor(IntPtr h, int id);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr LoadCursorFromFile(string f);
    [StructLayout(LayoutKind.Sequential)]
    public struct CURSORINFO { public int cbSize; public int flags; public IntPtr hCursor; public int x; public int y; }
    public static IntPtr GetCursorHandle() {
        CURSORINFO ci = new CURSORINFO();
        ci.cbSize = System.Runtime.InteropServices.Marshal.SizeOf(ci);
        return GetCursorInfo(ref ci) ? ci.hCursor : IntPtr.Zero;
    }
}

'

$regPath = "HKCU:\\Control Panel\\Cursors"
$regKeys = @{ "Arrow"="arrow";"Help"="help";"AppStarting"="appstarting";"Wait"="wait";
              "Crosshair"="cross";"IBeam"="ibeam";"NWPen"="pen";"No"="no";
              "SizeNS"="sizens";"SizeWE"="sizewe";"SizeNWSE"="sizenwse";"SizeNESW"="sizenesw";
              "SizeAll"="sizeall";"UpArrow"="uparrow";"Hand"="hand";"Pin"="pin";"Person"="person" }
$handleMap = @{}
foreach ($key in $regKeys.Keys) {
    try {
        $file = (Get-ItemProperty -Path $regPath -Name $key -EA Stop).$key
        if ($file -and (Test-Path $file)) {
            $h = [InputHelper]::LoadCursorFromFile($file)
            if ($h -ne [IntPtr]::Zero) { $handleMap[$h] = $regKeys[$key] }
        }
    } catch {}
}
$sysIds = @{32512="arrow";32513="ibeam";32514="wait";32515="cross";32516="uparrow";
            32642="sizenwse";32643="sizenesw";32644="sizewe";32645="sizens";
            32646="sizeall";32648="no";32649="hand";32650="appstarting";32651="help";
            32671="pin";32672="person"}
foreach ($id in $sysIds.Keys) {
    $h = [InputHelper]::LoadCursor([IntPtr]::Zero, $id)
    if ($h -ne [IntPtr]::Zero -and -not $handleMap.ContainsKey($h)) { $handleMap[$h] = $sysIds[$id] }
}
$prev = $false; $rprev = $false; $prevCursor = ""
while ($true) {
    $down  = ([InputHelper]::GetAsyncKeyState(0x01) -band 0x8000) -ne 0
    $rdown = ([InputHelper]::GetAsyncKeyState(0x02) -band 0x8000) -ne 0
    if ($down -and -not $prev)   { Write-Output 'c'; [Console]::Out.Flush() }
    if ($rdown -and -not $rprev) { Write-Output 'r'; [Console]::Out.Flush() }
    $prev = $down; $rprev = $rdown
    $h = [InputHelper]::GetCursorHandle()
    if ($h -ne [IntPtr]::Zero) {
        $ct = if ($handleMap.ContainsKey($h)) { $handleMap[$h] } else { "arrow" }
        if ($ct -ne $prevCursor) { Write-Output "cursor:$ct"; [Console]::Out.Flush(); $prevCursor = $ct }
    }
    Start-Sleep -Milliseconds 8
}
`
  const clickProc = spawn('powershell', ['-NonInteractive', '-Command', clickScript])
  let clickBuf = ''
  // Auto-clicker detection: >10 clicks/sec = auto clicker, pause trail
  let _clickTimes = [], _autoActive = false, _autoResumeTimer = null

  function sendTrailOff(reason) {
    if (!win || win.isDestroyed() || !winReady) return
    win.webContents.send('trail-off', reason)
  }
  function sendTrailOn() {
    if (_autoActive) return
    if (!win || win.isDestroyed() || !winReady) return
    win.webContents.send('trail-on')
  }

  clickProc.stdout.on('data', chunk => {
    clickBuf += chunk.toString()
    const lines = clickBuf.split('\n')
    clickBuf = lines.pop()
    for (const line of lines) {
      const ev = line.trim()
      if (!ev) continue

      if (!win || win.isDestroyed() || !winReady || paused) continue
      if (uiWin && !uiWin.isDestroyed()) {
        const pt = screen.getCursorScreenPoint()
        const b  = uiWin.getBounds()
        if (pt.x >= b.x && pt.x <= b.x + b.width && pt.y >= b.y && pt.y <= b.y + b.height) continue
      }

      const now = Date.now()
      if (ev === 'c' || ev === 'r') {
        // Track for auto-clicker detection
        _clickTimes.push(now)
        _clickTimes = _clickTimes.filter(t => now - t < 1000)
        if (_clickTimes.length > 10 && !_autoActive) {
          _autoActive = true
          sendTrailOff('autoclicker')
        }
        // Schedule resume 800ms after last click
        clearTimeout(_autoResumeTimer)
        _autoResumeTimer = setTimeout(() => {
          if (_autoActive) { _autoActive = false; sendTrailOn() }
        }, 800)

        // Only send burst if not suppressed
        if (!_autoActive) {
          if (ev === 'c') win.webContents.send('mouse-click')
          else            win.webContents.send('mouse-right-click')
        }
      } else if (ev.startsWith('cursor:')) {
        const type = ev.slice(7)
        const pts  = cursorScheme[type] || cursorScheme['arrow'] || savedCursorPts || defaultCursorPts
        if (pts) win.webContents.send('cursor-shape', pts)
      }
    }
  })
  app.on('will-quit', () => { try { clickProc.kill() } catch {} })

  const iconPath = path.join(__dirname, 'tray-icon.png')
  const icon = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 })
  tray = new Tray(icon)

  tray.on('double-click', () => openUI())

  setPaused(false)
})

app.on('will-quit', () => globalShortcut.unregisterAll())
app.on('window-all-closed', () => app.quit())
