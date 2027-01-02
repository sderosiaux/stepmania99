import { app, BrowserWindow, net, protocol } from 'electron';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { scanSongLibrary, describeLibrary, fileUnder, type ScanCache, type SongLibrary } from '../scripts/song-library';
import { parseMacSpAudioJson, type AudioOutputDevice } from '../src/audio/output-device';

// ============================================================================
// Desktop shell: the web build served from app://, songs read straight from
// disk. No dev server, no symlinks, no browser chrome to take Tab or focus.
//
// Song folders come from library.json in the app's data folder (OutFox's
// Songs by default on a Mac), then the songs bundled with the game.
// ============================================================================

/** Set by scripts/build-app.ts: a new build may parse differently, so it rescans */
declare const __BUILD_ID__: string;

const SCHEME = 'app';
const ORIGIN = `${SCHEME}://game`;
/** The web build's base path (vite.config.ts) */
const BASE = '/stepmania99/';
const DIST = path.join(__dirname, '..', 'dist');
/** Where OutFox keeps its songs on a Mac. Elsewhere there is no usual place: library.json starts empty */
const DEFAULT_SONG_DIRS = process.platform === 'darwin' ? ['/Applications/OutFox/Songs'] : [];

/** --background: never on screen, muted, no Dock icon, its own profile. For automated checks while the machine is in use. */
const BACKGROUND = process.argv.includes('--background');

// Full speed when the window is hidden or another app has focus (jukebox, alt-tab mid-song),
// and audio may start before the first key press
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// Chrome starts a frame before the last one is on its way. After a hitch the queue can stay longer for the rest of the
// song: from a key to the image, 5 readings out of 18 were at 32 ms or more, against none out of 18 one frame at a time
app.commandLine.appendSwitch('disable-main-frame-before-activation');

if (BACKGROUND) {
  app.setPath('userData', path.join(app.getPath('temp'), 'stepmania99-background'));
  app.dock?.hide();
}

protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
]);

// --------------------------------------------------------------------------
// Song library
// --------------------------------------------------------------------------

function songDirs(): string[] {
  const file = path.join(app.getPath('userData'), 'library.json');
  let dirs = DEFAULT_SONG_DIRS;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { songDirs?: unknown };
    if (Array.isArray(parsed.songDirs)) dirs = parsed.songDirs.filter((d): d is string => typeof d === 'string');
  } catch (e) {
    // First launch: write the defaults, so there is a file to edit
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') fs.writeFileSync(file, `${JSON.stringify({ songDirs: DEFAULT_SONG_DIRS }, null, 2)}\n`);
    else console.error(`${file} is not valid JSON: using the default song folders`, e);
  }
  return [...dirs, path.join(DIST, 'songs')];
}

async function loadLibrary(): Promise<SongLibrary> {
  const cacheFile = path.join(app.getPath('userData'), 'library-cache.json');
  let cache: ScanCache | null = null;
  try {
    cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as ScanCache;
  } catch {
    // First launch or unreadable: full scan
  }
  const t0 = performance.now();
  const { library, cache: next } = await scanSongLibrary(songDirs(), { cache, build: __BUILD_ID__, yieldEveryMs: 8 });
  console.log(`${describeLibrary(library)}, scanned in ${Math.round(performance.now() - t0)} ms`);
  fs.writeFile(cacheFile, JSON.stringify(next), (e) => e && console.error('Could not write the library cache', e));
  return library;
}

// --------------------------------------------------------------------------
// Active audio output device (macOS CoreAudio via SPAudioDataType, cached 1.5 s)
// --------------------------------------------------------------------------

let audioOutputCache: { at: number; promise: Promise<AudioOutputDevice | null> } | null = null;

function detectHostAudioOutput(): Promise<AudioOutputDevice | null> {
  if (process.platform !== 'darwin') return Promise.resolve(null);
  const now = performance.now();
  if (audioOutputCache && now - audioOutputCache.at < 1500) return audioOutputCache.promise;
  const promise = new Promise<AudioOutputDevice | null>((resolve) => {
    execFile('/usr/sbin/system_profiler', ['SPAudioDataType', '-json'], { timeout: 2500, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      if (err || !stdout) return resolve(null);
      resolve(parseMacSpAudioJson(stdout));
    });
  });
  audioOutputCache = { at: now, promise };
  return promise;
}

// --------------------------------------------------------------------------
// app:// — the build from dist/, the manifest from the scan, songs from their pack's folder
// --------------------------------------------------------------------------

const notFound = (): Response => new Response(null, { status: 404 });

/** A file under `root`, never outside it (a decoded URL can carry ../) */
async function serveFile(root: string, rel: string): Promise<Response> {
  const file = fileUnder(root, rel);
  if (!file) return notFound();
  try {
    return await net.fetch(pathToFileURL(file).toString());
  } catch {
    return notFound();
  }
}

function serve(library: Promise<SongLibrary>): void {
  protocol.handle(SCHEME, async (req) => {
    let rel: string;
    try {
      rel = decodeURIComponent(new URL(req.url).pathname);
    } catch {
      return notFound(); // malformed percent-encoding
    }
    if (!rel.startsWith(BASE)) return notFound();
    rel = rel.slice(BASE.length);
    if (rel === 'audio-output.json') return Response.json({ device: await detectHostAudioOutput() });
    if (rel === 'songs/manifest.json') return Response.json((await library).manifest);
    if (rel === 'songs/patterns.json') return Response.json((await library).patterns);
    if (rel.startsWith('songs/')) {
      const songRel = rel.slice('songs/'.length);
      const root = (await library).packRoots.get(songRel.split('/')[0]!);
      return root ? serveFile(root, songRel) : notFound();
    }
    return serveFile(DIST, rel || 'index.html');
  });
}

// --------------------------------------------------------------------------
// Window
// --------------------------------------------------------------------------

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    show: false,
    ...(BACKGROUND ? {} : { fullscreen: true }),
    // index.html's theme-color: no white flash before the first frame
    backgroundColor: '#05040d',
    title: 'StepMania 99',
    webPreferences: { backgroundThrottling: false, contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(ORIGIN)) e.preventDefault();
  });
  // Allow low-latency WebHID access for 1000 Hz USB dance pads and passive audio-output device label enumeration on app://
  win.webContents.session.setDevicePermissionHandler((details) => details.deviceType === 'hid' && details.origin === ORIGIN);
  win.webContents.session.setPermissionCheckHandler((_wc, permission, requestingOrigin) => permission === 'media' && requestingOrigin.startsWith(ORIGIN));
  if (BACKGROUND) win.webContents.setAudioMuted(true);
  else win.once('ready-to-show', () => win.show());
  void win.loadURL(`${ORIGIN}${BASE}`);
  return win;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win: BrowserWindow | null = null;
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  void app.whenReady().then(() => {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    const library = loadLibrary();
    library.catch((e) => console.error('Song library scan failed', e));
    serve(library);
    win = createWindow();
  });
}
