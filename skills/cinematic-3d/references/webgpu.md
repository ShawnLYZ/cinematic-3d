# Finishing with WebGPURenderer

For new scenes. It uses WebGPU where available and falls back to WebGL 2 by itself, with the same code.
Tested with three r188; `webgpu-finish.js` needs r188 or later.

## Setup

```js
import * as THREE from 'three/webgpu';
import { createFinish, reflectiveFloor } from './cinematic/webgpu-finish.js';
import { pickQuality, pixelRatio, roomLight, softShadow } from './cinematic/light-rig.js';

const quality = pickQuality();
const renderer = new THREE.WebGPURenderer({ antialias: quality === 'low' });  // high tier uses temporal AA
renderer.setPixelRatio(pixelRatio(quality));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
document.body.append(renderer.domElement);
await renderer.init();                                    // before PMREMGenerator or the first render

scene.environment = roomLight(new THREE.PMREMGenerator(renderer), { panels: [/* ... */] });
if (quality === 'high') reflectiveFloor(floorMesh);       // wet or polished ground only

const finish = createFinish({
  renderer, scene, camera, quality,
  ao: { radius: 0.5, strength: 1.2 },
  bloom: { strength: 0.25, radius: 0.6, threshold: 1 },   // or false
  grade: { exposure: 1.2, vignette: 0.3, grain: 0.035 },
  bounce: false,
});
renderer.setAnimationLoop(() => finish.render());         // replaces renderer.render(scene, camera)
```

On resize, update the camera and call `renderer.setSize()`; the passes follow. To change tier, call
`finish.dispose()` and create it again with `quality: 'low'`.

### Without a bundler

```html
<script type="importmap">{ "imports": {
  "three": "https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.module.js",
  "three/webgpu": "https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.webgpu.js",
  "three/tsl": "https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.tsl.js",
  "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.188.0/examples/jsm/"
} }</script>
```

Module scripts do not load from `file://`, so the page needs a local server (`npx serve`). Tell the user.

## The parts

- **Occlusion** darkens only indirect light, so lit surfaces stay clean. `ao.radius` is in metres: 0.2 for a
  tabletop, 0.5 for a room, 1-2 outdoors.
- **Bounce light, stored:** the first choice for rooms, because it costs almost nothing once made. Three comes with it:

  ```js
  import { LightProbeGrid } from 'three/addons/lighting/LightProbeGrid.js';
  const grid = new LightProbeGrid(width, height, depth, 10, 4, 9);   // size in metres, then points per axis
  grid.position.copy(roomCentre);                                    // keep it just inside the walls
  scene.add(grid);
  grid.bake(renderer, scene, { bounces: 2, near: 0.05, far: 40 });   // after lights and materials, before the first frame
  ```

  Aim for a point every metre or so. Bake again if lights or walls move. `lighting.md` explains what it does for a room.
- **Bounce light, live** (`bounce: true` in `createFinish()`, or a strength such as 3) follows moving lights and objects, but it
  is the heaviest effect here. Use it only when the light really moves, and compare two shots before keeping it.
- **`reflectiveFloor(mesh, { strength, blur, wobble, scale })`** needs a `PlaneGeometry`. Reflection follows the
  roughness map: puddles mirror, dry concrete does not. It draws the scene again, so use one per view.

On a laptop with integrated graphics at 1280x720, a small test room ran at 60 fps or better with everything
on, and at about 130 fps on the low tier.

## Pitfalls

- `onBeforeCompile` and raw `ShaderMaterial` do not work here. Use node materials (`colorNode`, `roughnessNode`).
- `EffectComposer` and its passes are for `WebGLRenderer` only.
- Transparent objects do not appear in the occlusion pre-pass, which is what you want for glass and beams.
- `RenderPipeline` applies tone mapping and colour conversion itself unless `outputColorTransform` is false.
  `createFinish()` handles it; applying both gives a washed-out picture.
