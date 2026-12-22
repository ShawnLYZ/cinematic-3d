# Light and camera

## Contents
- Start by switching light off
- Building the light
- Recipes by mood
- Bounce light
- Reflections need something to reflect
- Beams
- The camera
- Quality tiers

## Start by switching light off

A typical generated scene has something like this:

```js
scene.add(new THREE.HemisphereLight(0x9ebbd0, 0x39342c, 1.2));
scene.add(new THREE.AmbientLight(0x73818a, 1.2));
```

It guarantees that everything is visible, and that nothing has form. Good cinematography starts from the
other end: take away the light that has no source, and be brave enough to leave shadows. Remove both, look
at how dark it is, then add back only light that has a reason to be there.

## Building the light

1. **Main light.** Ask what lights this place in reality and put it there. A window or the sun is a
   `DirectionalLight`; a lamp or a ceiling hole is a `SpotLight` with `penumbra` 0.6-1.
2. **Counter light.** A weaker one with the opposite temperature: a warm lamp against a blue window, or a
   red exit sign against cold tubes. This contrast does more for mood than brightness does.
3. **Practicals.** Every visible lamp, tube or screen should give off light near where it is.
4. **Fill.** Use bounce light in place of ambient, or a low `environmentIntensity` where there is no room to
   bounce in, such as a product on a plain page.

```js
import { softShadow, roomLight, lightShaft } from './cinematic/light-rig.js';

renderer.shadowMap.enabled = true;
const key = softShadow(new THREE.SpotLight(0xffd9b0, 120, 14, 0.6, 0.8, 2), { softness: 6, far: 14 });
```

Set `castShadow` and `receiveShadow` on the meshes too. Spot and point lights fall off with distance
squared, so useful intensities are in the tens or hundreds for a room measured in metres; directional
lights stay around 1-6.

Shadow softness was one of the two things found to separate real images from fake ones. `softShadow()`
relies on `light.shadow.radius`, which works with the default `PCFShadowMap`. If the project sets
`PCFSoftShadowMap`, change it to `PCFShadowMap`: despite its name the soft type ignores the radius for spot and
directional lights, and recent versions have removed it. Give the shadow camera a tight `area`. If neither the light nor the objects move, pass `still: true`, which draws
the shadow map once. This matters most for point lights, since each redraws the scene six times.

## Recipes by mood

| Scene | Main | Counter | Environment | Exposure |
| --- | --- | --- | --- | --- |
| Morning room | Sun through the window, 0xffe2bd, 3-5 | Blue sky panel, weak | 0.3-0.5 | 1.0-1.2 |
| Evening room | Lamp, 0xffb36b, 20-60 | Dusk window, 0x7f9cff, weak | 0.15-0.3 | 1.1-1.4 |
| Garage, tunnel | Cold tubes, 0xd8e8ff | One warm or red accent | 0.2-0.5 | 1.1-1.4 |
| Overcast outdoors | Soft sky, `softness` 8+ | Wet ground reflects it | 0.6-1.0 | 1.0 |
| Product studio | Large white panel above | Two narrow strip panels at the sides | 0.8-1.2 | 1.0 |

These are starting points. Look at the picture and move from there.

## Bounce light

In a real room most surfaces are lit by other surfaces. Without that, a room lit only by its window is
nearly black; with ambient light instead, it is flat. Bounce light fills it from the right directions:
bright near the window, dark in corners, warm above a wooden floor.

```js
import { bounceLight, photographRoom } from './cinematic/bounce-light.js';   // WebGLRenderer, r160 and later

windowPane.material.color.set(0xbcd4ff).multiplyScalar(5);   // MeshBasicMaterial above 1 acts as an area light
const bounce = bounceLight({ renderer, scene, spacing: 0.7, outside: 0x3a3128 });
scene.environment = photographRoom({ renderer, scene, at: [0, 1.3, 0], outside: 0x3a3128 });
```

- Call it once, after the materials, lights, shadows and objects are in place, and before the first frame. A
  bedroom took about 1.5 s on integrated graphics; a larger `spacing` is faster.
- `outside` stands in for walls the scene does not have, such as those behind the camera. Without it a
  pale background pours light into the room.
- Pass `box` (the inside of the room) when the floor or ground runs far beyond the space you see.
- The light is stored, so call `bounce.bake()` after moving a lamp or a large object. Small moving things are
  lit correctly but do not cast bounced light.
- While running it costs very little, so keep it on the low tier. It carries most of the look.
- `photographRoom()` makes metal, glass and varnish reflect this room. It replaces `roomLight()` indoors.

With `WebGPURenderer`, use the grid that comes with three; see `webgpu.md`.

## Reflections need something to reflect

People judge gloss from what is reflected, so a perfect material in an empty scene looks dull. A study of
surface perception found that realistic, high-contrast surroundings make materials much easier to
recognise than a single point light does.

```js
scene.environment = roomLight(new THREE.PMREMGenerator(renderer), {
  walls: 0x0b0d10,
  panels: [
    { at: [0, 5, -6], size: [6, 1.5], color: 0xd8e8ff, power: 8 },   // strip light
    { at: [-8, 2, 2], size: [2, 3], color: 0xffa060, power: 4 },     // doorway
  ],
});
scene.environmentIntensity = 0.4;   // r163+; earlier: set envMapIntensity on each material
```

For a product, make `walls` light grey and use big panels: their edges draw the bright lines along the
shape. This is why studio photographs of phones and cars look the way they do.

## Beams

`lightShaft({ from, to, color, strength })` draws a dusty beam; call `shaft.update(camera, seconds)` every
frame and aim a real `SpotLight` along it. Use it when there is an opening the light could come from, and
only once per scene. It suits vents, skylights and blinds, and looks silly in a clean studio.

## The camera

- **Tone mapping:** AgX keeps bright colours from turning harsh and is the default here. It softens
  saturation, so use `NeutralToneMapping` when product or brand colours must stay exact.
- **Vignette** 0.2-0.35 for mood, 0-0.1 for products. **Grain** 0.02-0.04 for mood, 0-0.01 for products.
- **Bloom** threshold 1 or more, so only light sources glow. If white walls glow, the threshold is too low.
- **Lens:** field of view 30-45 looks photographic, and 75 looks like a game. Changing it alters the user's
  framing, so in an upgrade suggest it and leave it.

## Quality tiers

```js
import { pickQuality, pixelRatio, dropIfSlow } from './cinematic/light-rig.js';
let quality = pickQuality();                 // 'high' or 'low'; ?quality=low forces one
renderer.setPixelRatio(pixelRatio(quality));
const watch = dropIfSlow(() => switchToLow());   // call watch() every frame
```

Low keeps materials, shadows, stored bounce light, tone mapping, vignette and grain, which carry most of the
look, and drops occlusion, bloom, screen-space bounce light and mirrored floors. Without its mirror a puddle can go black, so on the
low tier use a smaller `wet` value or a stronger environment.

When the frame rate is too low, cut in this order and measure after each: `bounce` in `createFinish()` (WebGPU),
shadows that are redrawn although nothing moves (`still: true`), the number of shadow-casting lights (two or
three are plenty), mirror `scale`, very dense models, pixel ratio, bloom.
