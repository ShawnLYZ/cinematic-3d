#!/usr/bin/env node
/**
 * look.mjs - eyes for an agent that writes 3D.
 *
 * Opens a page in the locally installed Chrome/Edge (no window), screenshots it, and reports
 * what the picture and the Three.js scene are actually like: brightness spread, vertex count,
 * lights, materials with no surface detail, frame rate and console errors.
 *
 *   node look.mjs <url | file.html> [--out shot.png] [--before earlier.json]
 *                 [--size 1280x720] [--wait 2500] [--eval "js"] [--phone] [--root dir] [--disk]
 *   node look.mjs sheet <out.png> "Before=a.png" "Materials=b.png" "Final=c.png"
 *
 * --disk opens the file straight from disk, as a double-click would, instead of through a local server.
 *
 * Writes shot.png and shot.json. Exit code is 1 only when the page could not be captured;
 * warnings are for you to judge.
 *
 * The single dependency (puppeteer-core) is installed once into the system temp folder,
 * never into the user's project.
 */
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const HELP = readFileSync(new URL(import.meta.url), 'utf8').match(/\/\*\*([\s\S]*?)\*\//)[1].replace(/^ \* ?/gm, '');

// ---------------------------------------------------------------- arguments

const argv = process.argv.slice(2);
if (!argv.length || argv.includes('--help') || argv.includes('-h')) { console.log(HELP); process.exit(0); }

const opts = { out: 'look.png', size: '1280x720', wait: 2500 };
const rest = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--phone' || a === '--disk') opts[a.slice(2)] = true;
  else if (a.startsWith('--')) {
    if (argv[i + 1] === undefined) fail(`${a} needs a value`);
    opts[a.slice(2)] = argv[++i];
  } else rest.push(a);
}
for (const k of Object.keys(opts)) {
  if (!['out', 'size', 'wait', 'eval', 'phone', 'disk', 'root', 'before'].includes(k)) fail(`unknown option --${k}`);
}

function fail(message) { console.error(`look: ${message}`); process.exit(1); }

// ---------------------------------------------------------------- browser

function findBrowser() {
  const env = process.env;
  const win = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean).flatMap((d) => [
    path.join(d, 'Google/Chrome/Application/chrome.exe'),
    path.join(d, 'Microsoft/Edge/Application/msedge.exe'),
  ]);
  const mac = ['Google Chrome', 'Microsoft Edge', 'Chromium'].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`);
  const linux = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']
    .flatMap((n) => [`/usr/bin/${n}`, `/snap/bin/${n}`]);
  const found = [env.CHROME_PATH, ...win, ...mac, ...linux].find((p) => p && existsSync(p));
  if (!found) fail('no Chrome, Edge or Chromium found. Set CHROME_PATH to the browser executable.');
  return found;
}

async function loadPuppeteer() {
  const dir = path.join(tmpdir(), 'cinematic-3d-tools');
  const require = createRequire(path.join(dir, 'package.json'));
  const load = async () => import(pathToFileURL(require.resolve('puppeteer-core')).href);
  try { return await load(); } catch { /* first run */ }
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'package.json'), '{"private":true}');
  console.error(`look: first run, installing puppeteer-core into ${dir}`);
  const r = spawnSync('npm install puppeteer-core@26 --no-audit --no-fund --silent', { cwd: dir, shell: true, stdio: 'inherit' });
  if (r.status !== 0) fail('could not install puppeteer-core (is npm available and online?)');
  return load();
}

async function launch() {
  const args = [
    '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu', '--enable-unsafe-swiftshader',
    '--hide-scrollbars', '--mute-audio',
  ];
  if (process.getuid?.() === 0) args.push('--no-sandbox');
  const puppeteer = await loadPuppeteer();
  return (puppeteer.default ?? puppeteer).launch({ executablePath: findBrowser(), headless: true, args });
}

// ---------------------------------------------------------------- static server for local files

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.woff2': 'font/woff2',
};

async function serve(root) {
  const base = path.resolve(root);
  const server = createServer((req, res) => {
    let file = path.join(base, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (file !== base && !file.startsWith(base + path.sep)) { res.writeHead(403).end(); return; }
    if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

// ---------------------------------------------------------------- code that runs inside the page

/** Three.js announces every Scene and renderer it creates on this hook, so nothing in the project has to change. */
function installHook() {
  const seen = { renderers: [], drawn: new Map() };
  const hook = new EventTarget();
  hook.addEventListener('observe', ({ detail: o }) => {
    if (!o || typeof o.render !== 'function' || o.isScene) return;
    seen.renderers.push(o);
    const render = o.render;
    o.render = function (scene, camera) {
      if (scene?.isScene) seen.drawn.set(scene, camera);
      return render.apply(this, arguments);
    };
  });
  window.__THREE_DEVTOOLS__ = hook;
  window.__LOOK__ = seen;
}

function auditScene() {
  const seen = window.__LOOK__;
  const renderer = seen?.renderers.at(-1);
  if (!renderer) return null;
  const vertexCount = (scene) => {
    let vertices = 0, meshes = 0;
    scene.traverse((o) => {
      for (let q = o; q; q = q.parent) if (q.userData.effect) return; // beams and dust are light, not modelling
      const p = o.isMesh && o.geometry?.attributes?.position;
      if (p) { meshes++; vertices += p.count * (o.isInstancedMesh ? o.count : 1); }
    });
    return { vertices, meshes };
  };
  // Environment captures are scenes too; the one with the most geometry is the picture.
  const [scene] = [...seen.drawn.keys()].sort((a, b) => vertexCount(b).vertices - vertexCount(a).vertices);
  if (!scene) return null;

  const lights = [], materials = new Map();
  scene.traverseVisible((o) => {
    if (o.isLight) {
      lights.push({
        type: o.type, intensity: +o.intensity.toFixed(3), color: `#${o.color.getHexString()}`,
        shadow: !!o.castShadow, ...(o.castShadow && { shadowRadius: o.shadow?.radius }),
      });
    }
    if (o.isMesh) for (const m of [o.material].flat()) if (m) materials.set(m, (materials.get(m) ?? 0) + 1);
  });

  let lit = 0, litMeshes = 0, flatMeshes = 0;
  const flat = [];
  for (const [m, uses] of materials) {
    if (!(m.isMeshStandardMaterial || m.isMeshPhysicalMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial || m.isMeshStandardNodeMaterial)) continue;
    lit++; litMeshes += uses;
    const custom = m.normalNode || m.roughnessNode || m.colorNode || Object.hasOwn(m, 'onBeforeCompile');
    if (custom || m.normalMap || m.bumpMap || m.roughnessMap) continue;
    flatMeshes += uses;
    flat.push({ name: m.name || '(unnamed)', color: `#${m.color?.getHexString?.()}`, roughness: m.roughness, usedBy: uses });
  }
  flat.sort((a, b) => b.usedBy - a.usedBy);

  let gpu = 'unknown';
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { /* keep unknown */ }

  return {
    three: window.__THREE__ ?? '?',
    renderer: renderer.isWebGPURenderer ? `WebGPURenderer (${renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL 2 fallback'})` : 'WebGLRenderer',
    toneMapping: ['None', 'Linear', 'Reinhard', 'Cineon', 'ACES Filmic', 'Custom', 'AgX', 'Neutral'][renderer.toneMapping] ?? renderer.toneMapping,
    shadows: !!renderer.shadowMap?.enabled,
    environment: !!(scene.environment || scene.environmentNode),
    ...vertexCount(scene), lights, materials: lit, litMeshes, flatMeshes, flat: flat.slice(0, 8), gpu,
  };
}

async function measurePixels(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  const h = new Array(256).fill(0);
  for (let i = 0; i < d.length; i += 4) h[Math.round(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2])]++;
  return { h, n: c.width * c.height };
}

// ---------------------------------------------------------------- judging

function summarise({ h, n }) {
  const share = (a, b) => h.slice(a, b + 1).reduce((s, v) => s + v, 0) / n;
  const percentile = (q) => { let s = 0; for (let i = 0; i < 256; i++) if ((s += h[i]) >= q * n) return i; return 255; };
  let band = { from: 0, share: 0 };
  for (let i = 0; i <= 215; i++) { const s = share(i, i + 40); if (s > band.share) band = { from: i, share: s }; }
  const round = (v) => +(v * 100).toFixed(2);
  return {
    p5: percentile(0.05), median: percentile(0.5), p95: percentile(0.95),
    darkPct: round(share(0, 64)), blackPct: round(share(0, 8)), blownPct: round(share(250, 255)),
    band: { from: band.from, to: band.from + 40, pct: round(band.share) },
    bins: Array.from({ length: 16 }, (_, i) => round(share(i * 16, i * 16 + 15))),
  };
}

function judge(light, scene, before, fps, software) {
  const w = [];
  if (light.p95 - light.p5 < 6) w.push('The frame is almost one flat colour. It may be blank, still loading, or waiting for a click.');
  else if (light.band.pct >= 70) w.push(`${light.band.pct}% of pixels sit between brightness ${light.band.from} and ${light.band.to}. ${light.median < 45 ? 'Most of the frame is dark; make sure the subject still reads.' : 'That is what flat, evenly lit scenes look like.'}`);
  if (light.darkPct < 1) w.push(`Only ${light.darkPct}% of pixels are dark (0-64). Nothing anchors the image; check contact shadows and occlusion.`);
  if (light.blackPct > 45) w.push(`${light.blackPct}% of pixels are nearly black (0-8). Detail is being lost; lift exposure or add motivated light.`);
  if (light.blownPct > 15) w.push(`${light.blownPct}% of pixels are blown out (250+). Fine for a white page background, a fault elsewhere.`);
  if (scene) {
    const fill = scene.lights.filter((l) => /^(Ambient|Hemisphere)Light$/.test(l.type)).reduce((s, l) => s + l.intensity, 0);
    if (fill > 0.5) w.push(`Ambient + hemisphere light adds up to ${+fill.toFixed(2)}. It brightens every corner equally and hides materials.`);
    if (!scene.lights.some((l) => l.shadow)) w.push('No light casts a shadow.');
    if (scene.toneMapping === 'None') w.push('No tone mapping is set on the renderer (ignore this if a post-processing pass does it).');
    if (scene.litMeshes && scene.flatMeshes / scene.litMeshes > 0.34) w.push(`${scene.flatMeshes} of ${scene.litMeshes} lit meshes have no normal, bump or roughness detail.`);
  }
  if (before?.scene && scene) {
    const change = (scene.vertices - before.scene.vertices) / Math.max(1, before.scene.vertices) * 100;
    if (Math.abs(change) > 1) w.push(`Vertex count changed by ${change.toFixed(2)}% (${before.scene.vertices} -> ${scene.vertices}). An upgrade is meant to leave geometry alone.`);
  }
  if (fps !== null && !software && fps < 50) w.push(`About ${fps} fps on this machine. Lower the quality tier or cut the heaviest effect.`);
  return w;
}

function print(r, before) {
  const { light: l, scene: s } = r;
  const max = Math.max(...l.bins);
  console.log(`\n${r.image}`);
  console.log('\nBrightness (0 = black, 255 = white)');
  l.bins.forEach((v, i) => console.log(`  ${String(i * 16).padStart(3)}-${String(i * 16 + 15).padEnd(3)} ${'#'.repeat(Math.round(v / max * 40)).padEnd(40)} ${v}%`));
  const was = (k) => (before?.light ? `  (was ${before.light[k]})` : '');
  console.log(`  dark 0-64: ${l.darkPct}%${was('darkPct')}   median: ${l.median}${was('median')}   p5-p95: ${l.p5}-${l.p95}   busiest 40 levels: ${l.band.from}-${l.band.to} holds ${l.band.pct}%`);
  if (s) {
    console.log(`\nScene: three r${s.three}, ${s.renderer}, tone mapping ${s.toneMapping}, shadows ${s.shadows ? 'on' : 'off'}, environment map ${s.environment ? 'yes' : 'no'}`);
    console.log(`  ${s.vertices.toLocaleString('en')} vertices in ${s.meshes} meshes${before?.scene ? `  (was ${before.scene.vertices.toLocaleString('en')})` : ''}`);
    console.log(`  lights: ${s.lights.map((x) => `${x.type} ${x.intensity} ${x.color}${x.shadow ? ` shadow r${x.shadowRadius}` : ''}`).join('; ') || 'none'}`);
    console.log(`  materials: ${s.materials} lit; ${s.flatMeshes}/${s.litMeshes} meshes without surface detail`);
    for (const m of s.flat) console.log(`    flat: ${m.name} ${m.color} roughness ${m.roughness} (${m.usedBy} mesh${m.usedBy > 1 ? 'es' : ''})`);
    console.log(`  frame rate: ${r.fps ?? '?'} fps, capped at 60${r.software ? ', software rendering so ignore it' : ''}  [${s.gpu}]`);
  } else console.log('\nScene: no Three.js renderer found on this page, so only the picture was measured.');
  if (r.errors.length) { console.log('\nConsole problems'); for (const e of r.errors.slice(0, 10)) console.log(`  ${e}`); }
  console.log(r.warnings.length ? '\nWarnings: fix each one, or say why it suits this scene' : '\nNo warnings.');
  for (const x of r.warnings) console.log(`  - ${x}`);
  console.log(`\nNow open ${r.image} and look at it. Numbers cannot tell you whether it looks good.`);
}

// ---------------------------------------------------------------- commands

async function capture(target) {
  const [width, height] = opts.size.split('x').map(Number);
  if (!width || !height) fail('--size must look like 1280x720');
  const before = opts.before ? JSON.parse(readFileSync(opts.before, 'utf8')) : null;

  let url = target, local = null;
  if (!/^https?:/.test(target)) {
    const [file, query = ''] = target.split(/(?=[?#])/);
    if (!existsSync(file)) fail(`no such file: ${file}`);
    const root = path.resolve(opts.root ?? path.dirname(file));
    if (!opts.disk) local = await serve(root);
    url = opts.disk ? pathToFileURL(path.resolve(file)).href + query : `${local.origin}/${path.relative(root, path.resolve(file)).split(path.sep).map(encodeURIComponent).join('/')}${query}`;
  }

  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setViewport(opts.phone
      ? { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
      : { width, height, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(`error: ${String(e.message ?? e).slice(0, 300)}`));
    page.on('requestfailed', (q) => errors.push(`request failed: ${q.url().slice(0, 200)}`));
    page.on('response', (q) => { if (q.status() >= 400 && !q.url().endsWith('/favicon.ico')) errors.push(`HTTP ${q.status()}: ${q.url().slice(0, 200)}`); });
    page.on('console', (m) => { if (['error', 'warn'].includes(m.type()) && !/favicon|Failed to load resource/.test(m.text() + (m.location()?.url ?? ''))) errors.push(`${m.type()}: ${m.text().slice(0, 300)}`); });

    await page.evaluateOnNewDocument(installHook);
    await page.goto(url, { waitUntil: 'load', timeout: 30000 });
    if (opts.eval) await page.evaluate(opts.eval);
    // Wait for the first drawn frame (shader compilation can take seconds), then let it settle.
    await page.waitForFunction(() => window.__LOOK__?.drawn.size > 0, { timeout: 12000 }).catch(() => {});
    await new Promise((ok) => setTimeout(ok, Number(opts.wait)));

    const fps = await page.evaluate(() => new Promise((ok) => {
      let n = 0; const start = performance.now();
      const tick = (t) => { n++; if (t - start < 1500) requestAnimationFrame(tick); else ok(Math.min(60, Math.round((n - 1) / (t - start) * 1000))); };
      requestAnimationFrame(tick);
    }));

    const image = path.resolve(opts.out);
    mkdirSync(path.dirname(image), { recursive: true });
    const png = await page.screenshot({ path: image });
    const scene = await page.evaluate(auditScene);
    const blank = await browser.newPage();
    const pixels = await blank.evaluate(measurePixels, `data:image/png;base64,${Buffer.from(png).toString('base64')}`);

    const software = /swiftshader|llvmpipe|software|basic render/i.test(scene?.gpu ?? '');
    const light = summarise(pixels);
    const report = { image, url: local ? target : url, fps, software, light, scene, errors: [...new Set(errors)] };
    report.warnings = judge(light, scene, before, scene ? fps : null, software);
    writeFileSync(image.replace(/\.png$/i, '') + '.json', JSON.stringify(report, null, 2));
    print(report, before);
  } finally {
    await browser.close();
    local?.server.close();
  }
}

async function sheet([out, ...items]) {
  if (!out || !items.length) fail('usage: look.mjs sheet out.png "Label=a.png" "Label=b.png"');
  const cells = items.map((item) => {
    const cut = item.indexOf('=');
    const label = cut > 0 ? item.slice(0, cut) : path.basename(item);
    const file = cut > 0 ? item.slice(cut + 1) : item;
    if (!existsSync(file)) fail(`no such image: ${file}`);
    const safe = label.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
    return `<figure><img src="data:image/png;base64,${readFileSync(file).toString('base64')}"><figcaption>${safe}</figcaption></figure>`;
  });
  const cols = cells.length === 4 ? 2 : Math.min(3, cells.length);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1800, height: 600 });
    await page.setContent(`<style>body{margin:0;padding:16px;background:#111;color:#eee;font:20px system-ui;display:grid;grid-template-columns:repeat(${cols},1fr);gap:16px;box-sizing:border-box}figure{margin:0}img{width:100%;max-height:900px;object-fit:contain;object-position:left top;display:block}figcaption{padding-top:8px}</style>${cells.join('')}`);
    mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    await page.screenshot({ path: out, fullPage: true });
    console.log(path.resolve(out));
  } finally { await browser.close(); }
}

try {
  if (rest[0] === 'sheet') await sheet(rest.slice(1));
  else if (rest.length !== 1) fail('give exactly one url or html file (see --help)');
  else await capture(rest[0]);
} catch (e) { fail(e.message); }
