/**
 * bounce-light.js - light that comes off walls, floors and windows, for WebGLRenderer (r160 and later).
 *
 *   scene.environment = ...; lights, materials and shadows are all in place;
 *   const bounce = bounceLight({ renderer, scene, spacing: 0.8 });
 *   scene.environment = photographRoom({ renderer, scene, at: [0, 1.2, 0] });   // optional: true reflections
 *
 * At start-up it stands at a grid of points, looks in every direction, and stores what it sees; every
 * MeshStandardMaterial then reads its soft light from the nearest points. It replaces ambient light and
 * the diffuse part of scene.environment, so corners go dark and a red wall tints the floor beside it.
 * Bright MeshBasicMaterial panels (a window, a tube) become true area lights. After the start it costs
 * three texture reads per pixel, so keep it on the low tier too.
 *
 * The light is fixed once stored: call bounce.bake() again after moving lights or large objects.
 * With WebGPURenderer use LightProbeGrid from three/addons instead; see references/webgpu.md.
 */
import {
  Box3, Color, CubeCamera, Data3DTexture, DataUtils, FloatType, HalfFloatType, LinearFilter, Matrix4, PerspectiveCamera, PMREMGenerator,
  RGBAFormat, ShaderChunk, Vector3, WebGLCubeRenderTarget, WebGLRenderTarget,
} from 'three';

const FACES = [ // forward, right, up
  [[1, 0, 0], [0, 0, 1], [0, 1, 0]], [[-1, 0, 0], [0, 0, -1], [0, 1, 0]], [[0, 1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, -1, 0], [1, 0, 0], [0, 0, -1]], [[0, 0, 1], [-1, 0, 0], [0, 1, 0]], [[0, 0, -1], [1, 0, 0], [0, 1, 0]],
].map((f) => f.map((v) => new Vector3(...v)));

const perScene = new WeakMap(), patched = new WeakSet();

/** Run fn with beams, dust and other see-through effects hidden, and shadow maps drawn only once. */
function quietly(renderer, scene, outside, fn) {
  const hidden = [], { autoUpdate } = renderer.shadowMap, target = renderer.getRenderTarget(), background = scene.background;
  scene.traverse((o) => { if (o.visible && (o.userData.effect || o.isPoints || o.isSprite)) { o.visible = false; hidden.push(o); } });
  if (outside !== undefined) scene.background = new Color(outside);
  renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = true;
  try { return fn(); } finally {
    for (const o of hidden) o.visible = true;
    scene.background = background; renderer.shadowMap.autoUpdate = autoUpdate; renderer.setRenderTarget(target);
  }
}

/**
 * box       Box3 around the space to light. Default: everything that is lit. Pass the room's inside if the
 *           scene has a large ground plane or distant objects.
 * spacing   metres between points. About 0.8 for a room, 2 for a garage. At most 700 points are used.
 * bounces   how many times light bounces. 2 is enough; pale rooms gain a little from 3.
 * strength  1 is physically right.
 * outside   colour seen where the scene is open, such as missing walls behind the camera. Give it the
 *           rough brightness of those walls, or a pale background will flood the room with light.
 */
export function bounceLight({ renderer, scene, box, spacing = 1, bounces = 2, strength = 1, outside }) {
  scene.updateMatrixWorld(true);
  const lit = new Set();
  scene.traverse((o) => { if (o.isMesh && !o.userData.effect) for (const m of [o.material].flat()) if (m.isMeshStandardMaterial) lit.add(m); });
  if (!box) {
    box = new Box3();
    scene.traverse((o) => { if (o.isMesh && !o.userData.effect && [o.material].flat().some((m) => lit.has(m))) box.expandByObject(o); });
  }
  const size = box.getSize(new Vector3());
  let count, step = spacing;
  do { count = ['x', 'y', 'z'].map((a) => Math.max(2, Math.round(size[a] / step))); step *= 1.1; } while (count[0] * count[1] * count[2] > 700);
  const [nx, ny, nz] = count, total = nx * ny * nz, cell = new Vector3(size.x / nx, size.y / ny, size.z / nz);

  // Three volumes, one per colour channel: the average light, and which way it comes from.
  const volumes = [0, 1, 2].map(() => Object.assign(new Data3DTexture(new Uint16Array(total * 4), nx, ny, nz), {
    type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, needsUpdate: true,
  }));
  const values = {
    tBounceR: volumes[0], tBounceG: volumes[1], tBounceB: volumes[2], uBounceMin: box.min, uBounceSize: size,
    uBounceOff: Math.min(cell.x, cell.y, cell.z) * 0.3, uBounceK: strength,
  };
  if (!perScene.has(scene)) perScene.set(scene, {}); // a second call replaces the first instead of adding to it
  const uniforms = perScene.get(scene);
  for (const [name, value] of Object.entries(values)) (uniforms[name] ??= { value }).value = value;
  for (const m of lit) if (!patched.has(m)) { patch(m, uniforms); patched.add(m); }

  function bake() {
    const S = 12, perSheet = 32, sheet = new WebGLRenderTarget(S * 6, S * perSheet, { type: FloatType });
    const eye = new PerspectiveCamera(90, 1, 0.03, 200), pixels = new Float32Array(S * 6 * S * perSheet * 4), basis = new Matrix4(), back = new Vector3();
    // direction and solid angle of every pixel on every face
    const rays = FACES.map(([f, r, u]) => Array.from({ length: S * S }, (_, k) => {
      const a = ((k % S) + 0.5) / S * 2 - 1, b = (Math.floor(k / S) + 0.5) / S * 2 - 1;
      const d = f.clone().addScaledVector(r, a).addScaledVector(u, b), l = d.length(); d.divideScalar(l);
      return [d.x, d.y, d.z, 4 / (S * S * l * l * l)];
    }));
    quietly(renderer, scene, outside, () => {
      for (let round = 0; round < bounces; round++) {
        const found = [0, 1, 2].map(() => new Float32Array(total * 4));
        for (let first = 0; first < total; first += perSheet) {
          const last = Math.min(total, first + perSheet);
          sheet.scissorTest = true;
          for (let i = first; i < last; i++) {
            eye.position.set((i % nx + 0.5) * cell.x, (Math.floor(i / nx) % ny + 0.5) * cell.y, (Math.floor(i / (nx * ny)) + 0.5) * cell.z).add(box.min);
            FACES.forEach(([f, r, u], face) => {
              eye.quaternion.setFromRotationMatrix(basis.makeBasis(r, u, back.copy(f).negate()));
              sheet.viewport.set(face * S, (i - first) * S, S, S); sheet.scissor.copy(sheet.viewport);
              renderer.setRenderTarget(sheet); renderer.render(scene, eye);
            });
          }
          renderer.readRenderTargetPixels(sheet, 0, 0, S * 6, S * (last - first), pixels);
          for (let i = first; i < last; i++) for (let face = 0; face < 6; face++) for (let k = 0; k < S * S; k++) {
            const p = (((i - first) * S + Math.floor(k / S)) * S * 6 + face * S + (k % S)) * 4, [x, y, z, w] = rays[face][k];
            for (let c = 0; c < 3; c++) {
              const e = Math.min(pixels[p + c], 60) * w, v = found[c]; // the cap stops one tiny lamp from making blotches
              v[i * 4] += e * 0.25; v[i * 4 + 1] += e * x * 0.5; v[i * 4 + 2] += e * y * 0.5; v[i * 4 + 3] += e * z * 0.5;
            }
          }
        }
        volumes.forEach((t, c) => { for (let k = 0; k < total * 4; k++) t.image.data[k] = DataUtils.toHalfFloat(found[c][k]); t.needsUpdate = true; });
      }
    });
    sheet.dispose();
  }
  bake();
  return { bake, points: total, strength: uniforms.uBounceK, dispose() { uniforms.uBounceK.value = 0; for (const t of volumes) t.dispose(); } };
}

/** Teach one material to read the stored light. Keeps an onBeforeCompile it already has. */
function patch(material, uniforms) {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey.bind(material), ownKey = key();
  material.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBounceAt;')
      .replace('#include <project_vertex>', `#include <project_vertex>
      {
        vec4 at = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          at = instanceMatrix * at;
        #endif
        vBounceAt = (modelMatrix * at).xyz;
      }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
      uniform highp sampler3D tBounceR, tBounceG, tBounceB; uniform vec3 uBounceMin, uBounceSize; uniform float uBounceOff, uBounceK; varying vec3 vBounceAt;`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
      {
        vec3 n = inverseTransformDirection(geometryNormal, viewMatrix);
        vec3 at = (vBounceAt + n * uBounceOff - uBounceMin) / uBounceSize;   // step off the surface, so walls do not leak
        vec4 towards = vec4(1.0, n);
        irradiance = max(vec3(0.0), vec3(dot(texture(tBounceR, at), towards), dot(texture(tBounceG, at), towards), dot(texture(tBounceB, at), towards))) * uBounceK;
        ${ShaderChunk.lights_fragment_begin.includes('iblIrradiance') ? 'iblIrradiance = vec3(0.0);' : ''}
      }`);
  };
  material.customProgramCacheKey = () => `${ownKey}|bounce`;
  material.needsUpdate = true;
}

/**
 * Photograph the finished scene from one point and use it as the reflection environment, so that metal and
 * varnish mirror this room instead of a generic studio. Call it after bounceLight().
 */
export function photographRoom({ renderer, scene, at = [0, 1.2, 0], size = 256, outside }) {
  const target = new WebGLCubeRenderTarget(size, { type: HalfFloatType }), camera = new CubeCamera(0.05, 200, target), pmrem = new PMREMGenerator(renderer);
  camera.position.set(...at);
  quietly(renderer, scene, outside, () => camera.update(renderer, scene));
  const { texture } = pmrem.fromCubemap(target.texture);
  target.dispose(); pmrem.dispose();
  return texture;
}
