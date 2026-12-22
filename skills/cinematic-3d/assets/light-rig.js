/**
 * light-rig.js - motivated light for Three.js. Works with WebGLRenderer and WebGPURenderer.
 *
 *   softShadow(light, options)      real shadows with soft edges
 *   roomLight(pmrem, options)       a reflection environment built from bright panels in a dark room
 *   lightShaft(options)             a dusty beam of light
 *   pickQuality(), dropIfSlow()     high/low tier, and an automatic step down when frames are slow
 */
import {
  AdditiveBlending, BackSide, BoxGeometry, Color, DataTexture, DoubleSide, Group, InstancedMesh, LinearFilter, Matrix4, Mesh,
  MeshBasicMaterial, PlaneGeometry, Quaternion, Scene, Vector3,
} from 'three';

/**
 * Turn on shadows for a Directional, Spot or Point light. `softness` is the blur radius in shadow
 * texels: 2 is hard sun, 4-6 a window or lamp, 8+ an overcast sky or large panel. `area` is the
 * half-width of the lit region in metres (directional only); keep it tight, because the texels
 * are spread over it.
 *
 * `still: true` draws the shadow map once instead of every frame, a large saving when neither the light
 * nor the objects move (a point light redraws the scene six times). After moving or loading something,
 * set light.shadow.needsUpdate = true.
 */
export function softShadow(light, { softness = 5, size = 2048, area = 8, near = 0.1, far = 40, still = false } = {}) {
  light.castShadow = true;
  const { shadow } = light;
  shadow.mapSize.set(size, size);
  shadow.radius = softness;
  shadow.bias = -0.0002;
  shadow.normalBias = 0.02; // stops striped self-shadowing without lifting shadows off the ground
  const c = shadow.camera;
  c.near = near; c.far = far;
  if (light.isDirectionalLight) { c.left = c.bottom = -area; c.right = c.top = area; }
  c.updateProjectionMatrix();
  shadow.autoUpdate = !still;
  shadow.needsUpdate = true;
  return light;
}

/**
 * Materials only read as metal, lacquer or wet stone when they have something with contrast to
 * reflect. This builds that something out of your own lights: a dark room with bright panels.
 *
 *   scene.environment = roomLight(new PMREMGenerator(renderer), {
 *     walls: 0x0b0d10,
 *     panels: [{ at: [0, 4, -6], size: [3, 2], color: 0xbfd4ff, power: 12 }],   // the window
 *   });
 *
 * Put the panels where the scene's real light sources are. With WebGPURenderer, import
 * PMREMGenerator from 'three/webgpu' and call this after `await renderer.init()`.
 */
export function roomLight(pmrem, { walls = 0x101114, panels = [], blur = 0.02 } = {}) {
  const room = new Scene(), box = new BoxGeometry(), plane = new PlaneGeometry();
  const shell = new Mesh(box, new MeshBasicMaterial({ color: walls, side: BackSide }));
  shell.scale.setScalar(30);
  room.add(shell);
  for (const { at, size = [2, 2], color = 0xffffff, power = 5 } of panels) {
    const m = new Mesh(plane, new MeshBasicMaterial({ color: new Color(color).multiplyScalar(power), side: DoubleSide }));
    m.position.set(...at); m.scale.set(size[0], size[1], 1); m.lookAt(0, 0, 0);
    room.add(m);
  }
  const { texture } = pmrem.fromScene(room, blur);
  room.traverse((o) => o.material?.dispose());
  box.dispose(); plane.dispose();
  return texture;
}

/**
 * A soft beam with drifting dust, from `from` to `to` (metres). It is one camera-facing card, so it
 * costs almost nothing. Call shaft.update(camera, seconds) every frame. Pair it with a real
 * SpotLight along the same line, or the beam will not light anything.
 */
export function lightShaft({ from = [0, 4, 0], to = [0, 0, 0], top = 0.5, bottom = 1.1, color = 0xcfe2ff, strength = 0.25, dust = 70 } = {}) {
  const a = new Vector3(...from), b = new Vector3(...to), length = a.distanceTo(b), axis = a.clone().sub(b).normalize();
  const group = new Group();
  group.name = 'light shaft';
  group.position.copy(a).add(b).multiplyScalar(0.5);
  group.userData.effect = true; // look.mjs leaves effects out of the vertex count

  const n = 128, data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = (x + 0.5) / n * 2 - 1, v = (y + 0.5) / n, k = (y * n + x) * 4;
    const streak = 0.93 + 0.07 * Math.sin(u * 9 + 1);
    const glow = Math.cos(u * Math.PI / 2) ** 2 * streak * Math.min(1, (1 - v) * 14) * (0.25 + 0.75 * v) * Math.min(1, v * 5);
    data[k] = data[k + 1] = data[k + 2] = glow * 255; data[k + 3] = 255;
  }
  const map = new DataTexture(data, n, n);
  map.magFilter = map.minFilter = LinearFilter; map.needsUpdate = true;
  const additive = { blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide, fog: false };

  // Stacked rows keep the texture straight although the card is narrower at the top.
  const card = new PlaneGeometry(1, length, 1, 12), p = card.attributes.position;
  for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * 2 * (bottom + (top - bottom) * (p.getY(i) / length + 0.5)));
  const beam = new Mesh(card, new MeshBasicMaterial({ map, color: new Color(color).multiplyScalar(strength), ...additive }));
  beam.frustumCulled = false; beam.renderOrder = 10;
  group.add(beam);

  let motes = null;
  if (dust) {
    motes = new InstancedMesh(new PlaneGeometry(0.007, 0.007), new MeshBasicMaterial({ color: new Color(color).multiplyScalar(strength * 5), ...additive }), dust);
    const m = new Matrix4(), q = new Quaternion(), at = new Vector3(), one = new Vector3(), up = new Vector3(0, 1, 0);
    for (let i = 0; i < dust; i++) {
      const h = (i + 0.5) / dust, turn = i * 2.39996, r = (bottom + (top - bottom) * h) * 0.75 * Math.sqrt((i * 0.618) % 1);
      at.set(Math.cos(turn) * r, (h - 0.5) * length, Math.sin(turn) * r);
      m.compose(at, q.setFromAxisAngle(up, turn), one.setScalar(0.5 + ((i * 0.37) % 1)));
      motes.setMatrixAt(i, m);
    }
    motes.frustumCulled = false; motes.renderOrder = 11;
    group.add(motes);
  }

  const toCamera = new Vector3(), side = new Vector3(), front = new Vector3(), basis = new Matrix4();
  group.update = (camera, seconds = 0) => {
    toCamera.setFromMatrixPosition(camera.matrixWorld).sub(group.position);
    side.crossVectors(axis, toCamera).normalize(); front.crossVectors(side, axis);
    beam.quaternion.setFromRotationMatrix(basis.makeBasis(side, axis, front));
    if (motes) {
      motes.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), axis);
      motes.rotateY(seconds * 0.03);
      motes.position.copy(axis).multiplyScalar(Math.sin(seconds * 0.15) * 0.08);
    }
  };
  return group;
}

/** 'low' for phones, tablets and very small machines; 'high' otherwise. `?quality=low` overrides it. */
export function pickQuality() {
  const asked = new URLSearchParams(location.search).get('quality');
  if (asked === 'low' || asked === 'high') return asked;
  return matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency ?? 8) <= 4 ? 'low' : 'high';
}

/** Pixel ratio cap per tier. Above 2 nobody sees the difference, but every pass pays for it. */
export const pixelRatio = (quality) => Math.min(devicePixelRatio, quality === 'low' ? 1.25 : 2);

/**
 * Call the returned function once per frame. If the typical frame is slower than `fps` it calls
 * `onSlow` once. The first second is ignored, because shaders are still compiling then.
 */
export function dropIfSlow(onSlow, { fps = 50, frames = 90 } = {}) {
  let last = 0, start = 0, done = false;
  const times = [];
  return () => {
    if (done) return;
    const now = performance.now();
    start ||= now;
    if (now - start > 1000 && last && now - last < 250) times.push(now - last); // longer gaps are tab switches
    last = now;
    if (times.length < frames) return;
    done = true;
    if (times.sort((x, y) => x - y)[frames >> 1] > 1000 / fps) onSlow();
  };
}
