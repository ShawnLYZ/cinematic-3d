/**
 * surface-maps.js - procedural PBR surfaces for Three.js, no image files.
 *
 * Every surface starts from shared masks (scratches, chips, stains, puddles). One mask drives
 * colour, relief, roughness and metalness together, so a scratch that shows bare steel is also
 * a groove and also catches the light differently. Unrelated noise per channel is what makes
 * generated textures look like camouflage.
 *
 *   import { surface, metresUV } from './surface-maps.js';
 *   const paint = surface('paintedMetal', { color: 0x56663a, wear: 0.5, seed: 3 });
 *   mesh.material = new MeshStandardMaterial(paint.props);   // works with both renderers
 *   metresUV(mesh.geometry, 1.5);                            // one tile = 1.5 metres
 *
 * Works in WebGLRenderer and WebGPURenderer.
 */
import { BufferAttribute, Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, SRGBColorSpace, Vector2 } from 'three';

// ------------------------------------------------------------------ helpers

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const mix = (a, b, t) => a + (b - a) * t;
const step = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

function random(seed) { // mulberry32: repeatable, so a scene looks the same on every load
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable fractal noise, roughly 0..1 with mean 0.5. fx/fy are cells per tile, so unequal values stretch it. */
function noise(n, fx, fy, octaves, seed) {
  const out = new Float32Array(n * n);
  let amp = 0.5, total = 0;
  for (let o = 0; o < octaves; o++, fx *= 2, fy *= 2, amp *= 0.5) {
    if (fx > n / 2 || fy > n / 2) break;
    const rnd = random(seed * 31 + o + 1), grid = Float32Array.from({ length: fx * fy }, rnd);
    const x0 = new Int32Array(n), x1 = new Int32Array(n), sx = new Float32Array(n);
    for (let i = 0; i < n; i++) { const g = (i / n) * fx, k = Math.floor(g); x0[i] = k; x1[i] = (k + 1) % fx; sx[i] = step(0, 1, g - k); }
    for (let j = 0; j < n; j++) {
      const g = (j / n) * fy, k = Math.floor(g), a = k * fx, b = ((k + 1) % fy) * fx, sy = step(0, 1, g - k);
      for (let i = 0; i < n; i++) {
        const top = mix(grid[a + x0[i]], grid[a + x1[i]], sx[i]), bottom = mix(grid[b + x0[i]], grid[b + x1[i]], sx[i]);
        out[j * n + i] += amp * mix(top, bottom, sy);
      }
    }
    total += amp;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

/** Push one field around with another so edges turn ragged instead of blobby. */
function warp(n, field, by, amount) {
  const out = new Float32Array(n * n), px = amount * n;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, k2 = ((j + (n >> 1)) % n) * n + ((i + (n >> 2)) % n);
    const x = (Math.round(i + (by[k] - 0.5) * px) + n * 4) % n, y = (Math.round(j + (by[k2] - 0.5) * px) + n * 4) % n;
    out[k] = field[y * n + x];
  }
  return out;
}

/** The value that `share` of the field lies above: ask for "8% chipped" and get 8%. */
function cutoff(field, share) {
  const s = Float32Array.from({ length: 4096 }, (_, i) => field[Math.floor((i / 4096) * field.length)]).sort();
  return s[Math.floor(clamp(1 - share) * 4095)];
}

/** Tapered line scratches. */
function scratches(n, { count, min = 0.03, max = 0.25, width = 1, angle = null, spread = Math.PI, seed }) {
  const out = new Float32Array(n * n), rnd = random(seed);
  for (let s = 0; s < count; s++) {
    let x = rnd() * n, y = rnd() * n;
    const length = mix(min, max, rnd() ** 2) * n, depth = mix(0.35, 1, rnd()), w = width * mix(0.6, 1.4, rnd());
    let a = angle === null ? rnd() * Math.PI * 2 : angle + (rnd() - 0.5) * spread;
    const bend = (rnd() - 0.5) * 0.004;
    for (let t = 0; t < length; t += 0.5) {
      x += Math.cos(a) * 0.5; y += Math.sin(a) * 0.5; a += bend;
      const taper = Math.sin(Math.PI * clamp(t / length)) ** 0.5, r = Math.ceil(w);
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const cx = Math.floor(x) + dx, cy = Math.floor(y) + dy;
        const v = depth * taper * clamp(1 - Math.hypot(cx + 0.5 - x, cy + 0.5 - y) / (w + 0.5));
        const k = ((cy % n + n) % n) * n + ((cx % n + n) % n);
        if (v > out[k]) out[k] = v;
      }
    }
  }
  return out;
}

/** Small round pits. */
function pits(n, count, radius, seed) {
  const out = new Float32Array(n * n), rnd = random(seed);
  for (let s = 0; s < count; s++) {
    const x = rnd() * n, y = rnd() * n, r = radius * mix(0.4, 1.5, rnd() ** 2), R = Math.ceil(r);
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const cx = Math.floor(x) + dx, cy = Math.floor(y) + dy, v = 1 - step(r * 0.4, r, Math.hypot(cx + 0.5 - x, cy + 0.5 - y));
      const k = ((cy % n + n) % n) * n + ((cx % n + n) % n);
      if (v > out[k]) out[k] = v;
    }
  }
  return out;
}

/** Stains that run downhill from a mask. */
function drips(n, from, seed, reach = 0.985) {
  const out = new Float32Array(n * n), rnd = random(seed), strength = Float32Array.from({ length: n }, () => (rnd() > 0.55 ? rnd() : 0));
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let pass = 0; pass < 2; pass++) for (let j = n - 1; j >= 0; j--) {
      v = Math.max(v * reach, from[j * n + i] * strength[i]);
      out[j * n + i] = v;
    }
  }
  return out;
}

// ------------------------------------------------------------------ surfaces
// Each returns a function that fills p = { r, g, b, rough, metal, height, ao } for pixel k.
// Colours are sRGB 0..1. Height is 0..1 and is turned into a normal map using `relief`.

const SURFACES = {
  /** Painted steel: chips to bare metal with a rust rim, scratches, rust runs, grime. */
  paintedMetal(n, { color, wear, seed, edges }) {
    const broad = noise(n, 3, 3, 4, seed), fine = noise(n, 48, 48, 3, seed + 1), ragged = noise(n, 14, 14, 5, seed + 2);
    const chipField = warp(n, noise(n, 5, 5, 5, seed + 3), ragged, 0.12);
    // Panel chips and edge wear get separate budgets, otherwise the edges use up all the damage.
    const share = wear * 0.12, at = cutoff(chipField, share), core = cutoff(chipField, share * 0.45);
    const chip = chipField.map((v) => (wear ? step(at, at + 0.012, v) : 0)), bare = chipField.map((v) => (wear ? step(core, core + 0.015, v) : 0));
    if (edges && wear) edgeWear(n, ragged, chip, bare, 0.004 + 0.06 * wear);
    const light = scratches(n, { count: 150 * wear, max: 0.35, width: n / 700, seed: seed + 4 });
    const deep = scratches(n, { count: 55 * wear, min: 0.04, max: 0.3, width: n / 440, seed: seed + 5 });
    const run = drips(n, chip, seed + 6, 1 - 7 / n);
    return {
      relief: 0.0035,
      at(k, p) {
        const steel = Math.max(bare[k], step(0.6, 0.85, deep[k])), c = chip[k];
        const rust = clamp(c - steel), tone = mix(0.86, 1.1, broad[k]) * mix(0.97, 1.03, fine[k]), grime = step(0.5, 0.85, broad[k]) * wear;
        tint(p, color, tone * (1 - 0.35 * grime));
        blend(p, [0.68, 0.68, 0.6], light[k] * 0.45);
        blend(p, [0.3, 0.15, 0.07], run[k] * 0.55 * wear);
        blend(p, [mix(0.2, 0.36, ragged[k]), mix(0.1, 0.17, ragged[k]), 0.06], rust);
        blend(p, [0.6, 0.6, 0.6], steel);
        p.metal = steel;
        p.rough = mix(mix(0.42 + 0.22 * fine[k] + 0.25 * grime + 0.2 * light[k] + 0.25 * run[k], 0.92, rust), 0.26 + 0.3 * ragged[k], steel);
        p.height = 0.75 + 0.05 * fine[k] - 0.5 * c - 0.35 * deep[k] - 0.1 * light[k] + 0.18 * rust * ragged[k];
        p.ao = 1 - 0.35 * rust;
      },
    };
  },

  /** Concrete. `wet` (0..1) floods the low areas: darker, glossy and flat, with a damp rim. */
  concrete(n, { color, wear, wet, seed }) {
    const broad = noise(n, 2, 2, 5, seed), mid = noise(n, 9, 9, 5, seed + 1), fine = noise(n, 90, 90, 2, seed + 2);
    const pool = warp(n, noise(n, 2, 2, 4, seed + 3), mid, 0.1), pore = pits(n, 260, n / 260, seed + 4);
    const ridge = noise(n, 2, 2, 6, seed + 5), where = noise(n, 2, 2, 2, seed + 6), some = cutoff(where, 0.12 + 0.6 * wear);
    const at = cutoff(pool, wet), rim = cutoff(pool, Math.min(1, wet * 1.25 + 0.03));
    return {
      relief: 0.003,
      at(k, p) {
        // Distance to the contour in pixels (value / gradient) keeps the crack hairline-thin everywhere.
        const right = k % n === n - 1 ? k - n + 1 : k + 1, above = (k + n) % (n * n);
        const far = Math.abs(ridge[k] - 0.5) / (Math.hypot(ridge[right] - ridge[k], ridge[above] - ridge[k]) + 1e-4);
        const crack = wear ? (1 - step(0.4, n / 420, far)) * step(some, some + 0.08, where[k]) : 0;
        const water = wet ? step(at, at + 0.03, pool[k]) : 0, damp = wet ? step(rim, at + 0.015, pool[k]) : 0;
        tint(p, color, mix(0.72, 1.2, broad[k]) * mix(0.88, 1.12, mid[k]) * mix(0.93, 1.07, fine[k]) * (1 - 0.4 * pore[k]) * (1 - 0.6 * crack));
        const soak = 1 - 0.5 * damp; p.r *= soak; p.g *= soak; p.b *= soak * 1.02;
        p.rough = mix(mix(0.78 + 0.2 * mid[k], 0.5, damp), 0.045 + 0.05 * fine[k], water);
        p.height = mix(0.6 + 0.22 * mid[k] + 0.1 * fine[k] - 0.35 * pore[k] - 0.5 * crack, 0.6, water);
        p.ao = 1 - 0.5 * crack;
      },
    };
  },

  /** Wood with grain along U. `planks` splits it into boards across V; 0 gives one solid piece. */
  wood(n, { color, wear, planks, seed }) {
    const boards = Math.max(1, planks), rnd = random(seed);
    const board = Array.from({ length: boards }, () => ({ shift: Math.floor(rnd() * n), tone: mix(0.84, 1.12, rnd()), joint: Math.floor(rnd() * n) }));
    const fibre = noise(n, 4, 128, 2, seed), wave = noise(n, 2, 5, 2, seed + 1), pore = noise(n, 12, 200, 1, seed + 2);
    const mark = scratches(n, { count: 40 * wear, max: 0.2, width: n / 900, angle: 0, spread: 0.8, seed: seed + 3 });
    return {
      relief: 0.0011,
      at(k, p) {
        const x = k % n, y = (k / n) | 0, v = (y / n) * boards, b = board[v | 0], f = v % 1, s = ((y * n) + (x + b.shift) % n);
        const across = Math.min(f, 1 - f) * (n / boards), along = Math.abs(((x - b.joint + n * 1.5) % n) - n / 2);
        const gap = planks ? Math.max(1 - step(0.6, 2.2, across), 1 - step(0.6, 1.8, along)) : 0;
        const ring = 0.5 + 0.5 * Math.sin((v * (planks ? 3 : 14) + wave[s] * 6) * Math.PI * 2), dark = clamp(0.3 * ring + 0.7 * fibre[s]);
        tint(p, color, b.tone * mix(1.13, 0.74, dark) * (1 - 0.1 * step(0.62, 0.8, pore[s])));
        blend(p, [0.85, 0.75, 0.6], mark[k] * 0.2);
        blend(p, [0.07, 0.045, 0.03], gap * 0.85);
        p.rough = clamp(0.4 + 0.24 * dark + 0.18 * mark[k] + 0.4 * gap + 0.12 * (wave[k] - 0.5));
        p.height = 0.75 - 0.16 * dark - 0.12 * step(0.6, 0.8, pore[s]) - 0.7 * gap - 0.15 * mark[k];
        p.ao = 1 - 0.6 * gap;
      },
    };
  },

  /** Woven cloth. `wrinkle` (0..1) adds broad soft folds to the relief. */
  fabric(n, { color, wrinkle, threads, seed }) {
    const fuzz = noise(n, 100, 100, 2, seed), slub = noise(n, 6, threads, 1, seed + 1), slub2 = noise(n, threads, 6, 1, seed + 2);
    const bend = noise(n, 5, 5, 3, seed + 4), fold = warp(n, noise(n, 3, 4, 3, seed + 3), bend, 0.2);
    return {
      relief: 0.0012 + 0.03 * wrinkle,
      at(k, p) {
        const u = ((k % n) / n) * threads, v = (((k / n) | 0) / n) * threads, over = ((u | 0) + (v | 0)) & 1;
        const a = Math.sin((u % 1) * Math.PI), b = Math.sin((v % 1) * Math.PI), thread = over ? a * (0.55 + 0.45 * b) : b * (0.55 + 0.45 * a);
        tint(p, color, mix(0.74, 1.08, thread) * mix(0.9, 1.1, over ? slub2[k] : slub[k]) * mix(0.93, 1.07, fuzz[k]));
        p.rough = 0.86 + 0.12 * fuzz[k];
        const crease = 1 - Math.abs(2 * fold[k] - 1);
        p.height = mix(0.4 + 0.5 * thread + 0.08 * fuzz[k], crease + (0.03 * thread), clamp(wrinkle * 1.6));
        p.ao = mix(0.72, 1, thread);
      },
    };
  },

  /** Chunky knit: columns of V-shaped stitches. `threads` is the number of columns. */
  knit(n, { color, threads, seed }) {
    const cols = Math.max(4, Math.round(threads / 4)), fuzz = noise(n, 110, 110, 2, seed), broad = noise(n, 4, 4, 3, seed + 1);
    return {
      relief: 0.009,
      at(k, p) {
        const u = ((k % n) / n) * cols, side = Math.abs((u % 1) * 2 - 1), row = (((k / n) | 0) / n) * cols * 1.25 + side * 0.75;
        const loop = Math.sin((row % 1) * Math.PI) ** 0.7, limb = Math.sin(clamp(side * 0.92 + 0.08) * Math.PI) ** 0.6, yarn = loop * limb;
        const ply = 0.5 + 0.5 * Math.sin((row * 3 + side * 4) * Math.PI * 2);
        tint(p, color, mix(0.5, 1.1, yarn) * mix(0.94, 1.04, ply) * mix(0.9, 1.1, fuzz[k]) * mix(0.92, 1.08, broad[k]));
        p.rough = 0.92 + 0.07 * fuzz[k];
        p.height = 0.8 * yarn + 0.07 * ply * yarn + 0.1 * fuzz[k];
        p.ao = mix(0.5, 1, yarn);
      },
    };
  },

  /** Short pile carpet or felt. */
  carpet(n, { color, seed }) {
    const tuft = noise(n, 128, 128, 1, seed), clump = noise(n, 40, 40, 2, seed + 1), tread = noise(n, 3, 3, 3, seed + 2);
    return {
      relief: 0.006,
      at(k, p) {
        tint(p, color, mix(0.68, 1.2, tuft[k]) * mix(0.88, 1.12, clump[k]) * mix(0.9, 1.1, tread[k]));
        p.rough = 0.97; p.height = 0.65 * tuft[k] + 0.35 * clump[k]; p.ao = mix(0.65, 1, tuft[k]);
      },
    };
  },

  /** Painted wall: roller texture, faint uneven tone, a few scuffs. */
  plaster(n, { color, wear, seed }) {
    const roller = noise(n, 60, 60, 3, seed), broad = noise(n, 2, 2, 4, seed + 1), scuff = scratches(n, { count: 14 * wear, max: 0.12, width: n / 500, seed: seed + 2 });
    const dirt = noise(n, 5, 5, 5, seed + 3);
    return {
      relief: 0.0011,
      at(k, p) {
        tint(p, color, mix(0.95, 1.04, broad[k]) * mix(0.985, 1.015, roller[k]) * (1 - 0.1 * wear * step(0.5, 0.95, dirt[k])) * (1 - 0.12 * scuff[k]));
        p.rough = 0.8 + 0.14 * roller[k] - 0.12 * scuff[k]; p.height = 0.5 + 0.4 * roller[k] + 0.1 * broad[k] - 0.15 * scuff[k]; p.ao = 1;
      },
    };
  },

  /** Clean manufactured surface (plastic, lacquer, ceramic). No damage at wear 0: only uneven gloss and faint waviness. */
  coat(n, { color, gloss, wear, seed }) {
    const wave = noise(n, 14, 14, 2, seed), smudge = warp(n, noise(n, 4, 4, 4, seed + 1), wave, 0.15), grain = noise(n, 120, 120, 1, seed + 2);
    const hair = scratches(n, { count: 60 * wear, max: 0.15, width: n / 1100, seed: seed + 3 });
    return {
      relief: 0.00025,
      at(k, p) {
        tint(p, color, mix(0.99, 1.01, smudge[k]));
        p.rough = clamp(1 - gloss + 0.16 * (smudge[k] - 0.5) + 0.05 * (grain[k] - 0.5) + 0.25 * hair[k], 0.03, 1);
        p.height = 0.5 + 0.35 * wave[k] + 0.12 * grain[k] - 0.4 * hair[k]; p.ao = 1;
      },
    };
  },

  /** Brushed or machined metal with the brushing along U. */
  brushedMetal(n, { color, gloss, wear, seed }) {
    const brush = noise(n, 2, 200, 1, seed), brush2 = noise(n, 5, 120, 2, seed + 1), smudge = noise(n, 4, 4, 4, seed + 2);
    const mark = scratches(n, { count: 40 * wear, max: 0.2, width: n / 900, seed: seed + 3 });
    return {
      relief: 0.0004,
      at(k, p) {
        const s = 0.5 * brush[k] + 0.5 * brush2[k];
        tint(p, color, mix(0.93, 1.05, s) * (1 - 0.1 * mark[k]));
        p.metal = 1; p.rough = clamp(1 - gloss + 0.22 * (s - 0.5) + 0.18 * (smudge[k] - 0.5) + 0.2 * mark[k], 0.05, 1);
        p.height = 0.5 + 0.5 * s - 0.5 * mark[k]; p.ao = 1;
      },
    };
  },
};

const DEFAULTS = {
  paintedMetal: { color: 0x56663a, wear: 0.5 }, concrete: { color: 0x8b8d8a, wear: 0.4 }, wood: { color: 0xb98a5a, wear: 0.2 },
  fabric: { color: 0xd9d4c8 }, knit: { color: 0x9a8f82 }, carpet: { color: 0xb8a78a }, plaster: { color: 0xd8d6cf, wear: 0.2 },
  coat: { color: 0xeeeeee, gloss: 0.65 }, brushedMetal: { color: 0xb8bcc2, gloss: 0.65 },
};

function tint(p, c, k) { p.r = c[0] * k; p.g = c[1] * k; p.b = c[2] * k; }
function blend(p, c, t) { p.r = mix(p.r, c[0], t); p.g = mix(p.g, c[1], t); p.b = mix(p.b, c[2], t); }
/** Wear along the border of a 0..1 face. Each side samples different noise, so opposite edges do not match. */
function edgeWear(n, ragged, chip, bare, width) {
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, sides = [i, n - 1 - i, j, n - 1 - j];
    for (let s = 0; s < 4; s++) {
      const d = sides[s] / n;
      if (d > width * 2.5) continue;
      const reach = width * clamp((ragged[(k + s * 7919 * n + s * 131) % (n * n)] - 0.36) * 5, 0, 2.2);
      chip[k] = Math.max(chip[k], 1 - step(reach * 0.93, reach + 0.002, d));
      bare[k] = Math.max(bare[k], 1 - step(reach * 0.6, reach * 0.72 + 0.002, d));
    }
  }
}

// ------------------------------------------------------------------ public API

/**
 * Build a surface. Options: color, wear 0..1, seed, size (512; use 1024 for close-ups), relief
 * (multiplier on bumpiness), plus: wet (concrete), planks (wood), wrinkle and threads (fabric, knit),
 * gloss (coat, brushedMetal), edges (paintedMetal on objects whose faces each map 0..1, like crates).
 *
 * Returns { props, map, normalMap, ormMap, dispose }. Spread `props` into a MeshStandardMaterial.
 */
export function surface(kind, options = {}) {
  if (!SURFACES[kind]) throw new Error(`surface: unknown kind "${kind}". Use one of ${Object.keys(SURFACES).join(', ')}.`);
  const o = { wear: 0, wet: 0, planks: 0, wrinkle: 0, threads: 64, gloss: 0.5, edges: false, seed: 1, size: 512, relief: 1, ...DEFAULTS[kind], ...options };
  const n = o.size, rgb = new Color(o.color).getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace);
  const { relief, at } = SURFACES[kind](n, { ...o, color: [rgb.r, rgb.g, rgb.b] });

  const colour = new Uint8Array(n * n * 4), orm = new Uint8Array(n * n * 4), normal = new Uint8Array(n * n * 4), height = new Float32Array(n * n);
  const p = { r: 0, g: 0, b: 0, rough: 0.5, metal: 0, height: 0.5, ao: 1 }, byte = (v) => clamp(v) * 255 + 0.5;
  for (let k = 0, i = 0; k < n * n; k++, i += 4) {
    p.metal = 0;
    at(k, p);
    colour[i] = byte(p.r); colour[i + 1] = byte(p.g); colour[i + 2] = byte(p.b); colour[i + 3] = 255;
    orm[i] = byte(p.ao); orm[i + 1] = byte(p.rough); orm[i + 2] = byte(p.metal); orm[i + 3] = 255;
    height[k] = p.height;
  }
  const slope = relief * o.relief * n * 0.5;
  for (let j = 0, i = 0; j < n; j++) {
    const up = ((j + 1) % n) * n, down = ((j - 1 + n) % n) * n, row = j * n;
    for (let x = 0; x < n; x++, i += 4) {
      const dx = (height[row + (x - 1 + n) % n] - height[row + (x + 1) % n]) * slope;
      const dy = (height[down + x] - height[up + x]) * slope, l = 1 / Math.hypot(dx, dy, 1);
      normal[i] = byte(dx * l * 0.5 + 0.5); normal[i + 1] = byte(dy * l * 0.5 + 0.5); normal[i + 2] = byte(l * 0.5 + 0.5); normal[i + 3] = 255;
    }
  }

  const texture = (data, colorSpace) => Object.assign(new DataTexture(data, n, n), {
    colorSpace, wrapS: RepeatWrapping, wrapT: RepeatWrapping, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter,
    generateMipmaps: true, anisotropy: 8, needsUpdate: true,
  });
  const map = texture(colour, SRGBColorSpace), normalMap = texture(normal, NoColorSpace), ormMap = texture(orm, NoColorSpace);
  return {
    map, normalMap, ormMap,
    // roughness and metalness multiply the maps, so they must stay at 1 for the maps to mean anything.
    props: { map, normalMap, normalScale: new Vector2(1, 1), roughnessMap: ormMap, metalnessMap: ormMap, aoMap: ormMap, roughness: 1, metalness: 1 },
    repeat(x, y = x) { for (const t of [map, normalMap, ormMap]) t.repeat.set(x, y); return this; },
    dispose() { for (const t of [map, normalMap, ormMap]) t.dispose(); },
  };
}

/**
 * Give flat-sided geometry (boxes, planes, extrusions) UVs measured in metres, so a 6 m wall and a
 * 0.4 m shelf share the same grain size. Only UVs change; vertices stay as they were. Pass the
 * mesh's scale if it is not 1. Not for spheres or organic shapes: use repeat() there.
 */
export function metresUV(geometry, tile = 1, scale = { x: 1, y: 1, z: 1 }) {
  const { position, normal } = geometry.attributes, uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i) * scale.x, y = position.getY(i) * scale.y, z = position.getZ(i) * scale.z;
    const nx = Math.abs(normal.getX(i)), ny = Math.abs(normal.getY(i)), nz = Math.abs(normal.getZ(i));
    const [u, v] = nx >= ny && nx >= nz ? [z, y] : ny >= nz ? [x, z] : [x, y];
    uv[i * 2] = u / tile; uv[i * 2 + 1] = v / tile;
  }
  geometry.setAttribute('uv', new BufferAttribute(uv, 2));
  return geometry;
}

export const SURFACE_KINDS = Object.keys(SURFACES);
