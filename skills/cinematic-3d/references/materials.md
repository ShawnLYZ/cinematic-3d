# Materials

## Contents
- Using `surface()`
- Which surface for what
- Scale and UVs
- Things beyond the kit
- Models that already have textures
- Mistakes that show

## Using `surface()`

```js
import { surface, metresUV } from './cinematic/surface-maps.js';

const paint = surface('paintedMetal', { color: 0x56663a, wear: 0.5, edges: true, seed: 3, size: 1024 });
crate.material = new THREE.MeshStandardMaterial(paint.props);
```

The usual starting point, `{ color, roughness: 0.3, metalness: 0.1 }`, describes plastic. `props` replaces
it with a colour map, a normal map and a packed occlusion/roughness/metalness map. Leave `roughness` and
`metalness` at 1, because they multiply the maps.

A 512 map takes roughly 20-90 ms to generate and a 1024 map about 250 ms. Reuse one surface for many
meshes, and keep 1024 for what the camera sees up close. Two or three seeds are enough to stop identical
objects looking cloned.

## Which surface for what

| Kind | Default wear | Extra options | Suits |
| --- | --- | --- | --- |
| `paintedMetal` | 0.5 | `edges` | crates, lockers, machines, pipes, car parks |
| `concrete` | 0.4 | `wet` 0..1 | floors, pillars, pavements; `wet: 0.4` gives puddles |
| `wood` | 0.2 | `planks` (boards per tile) | furniture, floors, frames |
| `fabric` | - | `wrinkle` 0..1, `threads` | bedding, curtains, upholstery |
| `knit` | - | `threads` | throws, jumpers, chunky cushions |
| `carpet` | - | - | rugs, fitted carpet |
| `plaster` | 0.2 | - | painted walls and ceilings |
| `coat` | 0 | `gloss` 0..1 | product shells, lacquer, ceramics, smooth plastic |
| `brushedMetal` | 0 | `gloss` | appliances, handles, trims, watch cases |

All take `color`, `wear`, `seed`, `size` and `relief` (bumpiness multiplier).

`wear` is the honesty dial. 0.05-0.2 is a cared-for home, 0.4-0.6 a working place, 0.8 and above is
abandoned. Products stay near 0. Vary it between objects; if everything is equally worn, it looks sprayed on.

`edges: true` puts wear along the border of each 0..1 UV face, so use it on boxes with their original UVs,
without `metresUV()`.

## Scale and UVs

Wrong scale gives a scene away at once: planks a metre wide, or cloth threads as thick as rope.

```js
metresUV(wall.geometry, 2);             // one tile = 2 m
metresUV(shelf.geometry, 1, shelf.scale);  // pass the scale if the mesh is scaled
paint.repeat(3, 1);                     // spheres, cylinders and organic shapes
```

`metresUV()` rewrites UVs only. If several meshes share one geometry, call it once. Sensible tile sizes:
concrete 3-4 m, plaster 2 m, planks 1 m with `planks: 5`, fabric and knit 0.3-0.6 m, carpet 0.5-1 m.

## Things beyond the kit

- **Glass:** `MeshPhysicalMaterial({ transmission: 1, thickness: 0.01, roughness: 0.05, ior: 1.5 })`.
  Transmission redraws the scene, so for ordinary windows a thin, reflective, transparent material is
  cheaper and looks fine.
- **Car paint, lacquer, phone shells:** `MeshPhysicalMaterial({ ...coat.props, clearcoat: 1, clearcoatRoughness: 0.05 })`.
- **Velvet and soft bedding:** add `sheen: 1, sheenRoughness: 0.6, sheenColor`.
- **Skin, leaves, wax:** light passes through them. A thin `transmission`, or a little warm emissive on
  the lit side, is a reasonable approximation.
- **Screens and lamps:** `MeshBasicMaterial` with a colour above 1 (`color.multiplyScalar(6)`), so tone
  mapping and bloom treat it as a light source. Pair it with a real light.
- **Labels, logos, signs:** draw them on a canvas texture, then give them the same roughness map as the
  surface below.

For your own shaders keep the central rule: calculate one mask, then use it for colour, height, roughness
and metalness together. Separate noise for each channel turns into camouflage.

## Models that already have textures

Keep their maps. Look for what is missing: a lone colour map with a constant roughness gains a lot from a
roughness map alone (`material.roughnessMap = surface('coat', { gloss: 0.5 }).ormMap; material.roughness = 1`).
Set `texture.anisotropy = 8` on floors and walls seen at an angle. Colour maps need `SRGBColorSpace`; normal
and roughness maps must not have it.

## Mistakes that show

- Metalness around 0.5 over a whole surface. Materials are metal or they are not; only chips and dirt mix.
- Pure black or pure white base colours. Real ones sit roughly between 0x1a1a1a and 0xf0f0f0.
- The same damage on every face or every object. Change `seed`, or rotate the object.
- Relief so strong that paint looks like bark. Lower `relief` until you notice it only in raking light.
- Judging materials under flat light. Wait for stage 3 before turning everything up.
