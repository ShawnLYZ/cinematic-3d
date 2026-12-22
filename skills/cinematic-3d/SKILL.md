---
name: cinematic-3d
description: Make Three.js and React Three Fiber scenes look filmed instead of computer-generated, by fixing surfaces, light and camera without remodelling, or build new scenes to that standard. Use this skill whenever the user is creating, improving or debugging the look of anything 3D in code - a room, product viewer, configurator, game level, hero section, WebGL or WebGPU demo - even if they only say it looks plastic, flat, fake, cheap, washed out, lifeless or "like AI made it", or ask for realistic materials, better lighting, shadows, reflections, wet floors, PBR textures, ambient occlusion, bloom, film grain or a cinematic mood. Not for cartoon, painted, printed or other stylised looks, Unity, Blender, Unreal or Babylon.js work, 3D charts, or CSS-only 3D effects.
---

# Cinematic 3D

AI-written 3D looks fake for a predictable reason, and it is seldom the modelling. In a study of what
makes images look real, the number of objects, the variety of shapes and the number of lights made no
significant difference. How smooth the surfaces were and how soft the shadows were did. Left alone,
code tends to produce exactly the wrong pair: one colour with one roughness number on every object,
under ambient light that reaches every corner equally.

So spend the effort there. The same crate, with the same vertices, stops looking like a toy once its
paint is chipped, the bare steel in the chip reflects differently from the paint around it, and light
comes from somewhere. The aim is to put back the traces of a world that has been lived in.

Order matters. Good materials look dead under flat light, and dramatic light on plain plastic is just
dramatic plastic. Do surfaces, then light, then camera, and look at the picture after each.

## What you have

| File | Use |
| --- | --- |
| `scripts/look.mjs` | Screenshots a page and reports brightness, vertex count, lights, flat materials, frame rate and errors. Run it; there is no need to read it. |
| `scripts/inline.mjs` | Folds the kit into a single HTML page, so that it still opens with a double-click |
| `assets/surface-maps.js` | Generated surfaces: painted metal, concrete, wood, fabric, knit, carpet, plaster, clean coat, brushed metal |
| `assets/light-rig.js` | Soft shadows, a reflection environment made from your own lights, dusty light beams, quality tiers |
| `assets/bounce-light.js` | Light that comes off walls and through windows, and reflections of the real room, for `WebGLRenderer` |
| `assets/webgpu-finish.js` | Occlusion, bounce light, wet floors, bloom, tone mapping, vignette, grain for `WebGPURenderer` |
| `assets/webgl-finish.js` | The same for `WebGLRenderer` |

Copy the assets you need into the project (for example `src/cinematic/`) and import them from there.
They are ordinary source files that depend only on `three`, so adapt them freely. Try the kit before
writing a system of your own: a home-made light baker or texture painter can take most of an hour, and
the picture usually gains more from another look at colour, scale and light.

## Stage 0: Look first

Find out what the scene is and which stack it uses: renderer, `three` version, plain or React, bundler
or a single HTML file. If it is a file that opens with a double-click today, note that, because it has to
open that way when you finish. Then take the "before" shot from the view a visitor sees first.

```bash
node <skill>/scripts/look.mjs http://localhost:5173 --out <shots>/0-before.png
node <skill>/scripts/look.mjs page.html --out <shots>/0-before.png     # static files are served for you
```

`--eval "js"` runs code before the shot (dismiss a dialog, move a camera), `--wait` allows for loading,
`--phone` emulates a phone. Keep shots outside the shipped source.

Open the image. Then decide in one or two sentences what this scene should feel like and what a
photograph of the real thing would show: where the light comes from, what is worn, what is clean. The
rest of the work follows from that decision, so match it to the subject:

- **Lived-in places** (garage, workshop, street, old house): visible wear, real darkness, strong contrast.
- **Homes, cafes, offices:** cloth, grain, gentle use; daylight or lamps; shadows soft but present.
- **Products and showrooms:** nearly perfect surfaces and a bright, controlled studio. Faint variation in
  roughness, crisp reflections and a soft contact shadow do the work. Rust, gloom and heavy grain would
  be damage, and so would changing the brand's colours or background.
- **Deliberately stylised scenes** (toon, low-poly, flat), or requests for such a look: switch to the
  `stylized-3d` skill if you have it. Otherwise keep the style, improve light, shadow and occlusion, and
  leave the surfaces alone.

## Stage 1: Geometry

**Upgrading:** leave it alone. Same meshes, same vertices, same camera, same behaviour. That proves the
improvement came from surfaces and light, and it keeps the user's work intact. If a shape still gives the
scene away, finish the other stages and offer to fix it at the end (see "Working with the user").

**Building new:** get the scene complete and in real metres before any polish. Use plausible sizes, small
bevels on hard edges (`RoundedBoxGeometry` from the addons), thickness on things that have it, and
objects that explain the place: pipes, cables, skirting, switches. Set the camera at a height where a
person would hold one. Then treat the geometry as finished.

## Stage 2: Materials

Read `references/materials.md`. In short:

- Replace single roughness and metalness numbers with maps, because real surfaces are never equally
  shiny all over. That variation is what the eye checks.
- One cause drives every channel. A scratch changes colour, relief, roughness and metalness in the same
  place. `surface()` does this for you; if you write your own shader, keep the rule.
- Put wear where hands, feet, water and gravity would put it: edges, corners, below bolts, near doors.
- Size textures in metres with `metresUV()`, so that neighbouring objects share one scale.

Take a shot. Expect it to look better but still flat. That is normal, because the light has not changed.

## Stage 3: Light and camera

Read `references/lighting.md`, then the file for the renderer:

- `references/webgpu.md` for new scenes, or projects already on `WebGPURenderer`
- `references/webgl.md` for projects on `WebGLRenderer`, including React Three Fiber

The order inside this stage:

1. **Switch off the fake light.** Remove `AmbientLight` and `HemisphereLight`, or cut them to a trace.
   They light every corner equally, which erases form and hides the materials you just made.
2. **Light it from somewhere.** One main source with a visible reason (window, lamp, tube, sky), and a
   second with a different colour temperature. Soft shadows. Let some areas stay dark.
3. **Give surfaces something to reflect.** A small environment with bright panels where the lights are.
4. **Let light interact.** Bounce light first: indoors it does more than anything else here, because it
   fills a room from its window and lamps, and lets corners stay dark. Then occlusion where things touch,
   and reflections on wet or polished floors.
5. **Finish like a camera.** Tone mapping, slight vignette, fine grain. If someone notices the grain or
   the vignette, there is too much of it.

If the result is too dark, raise the main light or the exposure. Adding ambient light back undoes the stage.

## Stage 4: Prove it

```bash
node <skill>/scripts/look.mjs <page> --out <shots>/3-final.png --before <shots>/0-before.json
node <skill>/scripts/look.mjs sheet <shots>/compare.png "Before=..." "Materials=..." "Final=..."
```

Open the comparison and be a hard judge. Does the subject read at a glance? Does anything still look like
plastic? Are textures stretched, tiled, or the wrong size? Do objects sit on the floor or float? Then fix
what you see. One more round of looking usually helps more than one more effect. In an upgrade, faults in
the shapes themselves are not yours to fix yet: note them for the offer at the end.

The warnings are a prompt to think, not a score. Fix each one or say why it suits this scene: a white
product page is meant to have few dark pixels. For scale, one flat bedroom had 80% of its pixels within
40 brightness levels and almost none dark; after relighting, dark pixels went from 1.4% to 60%. Do not
chase those figures elsewhere.

**Speed.** The target is 60 fps on an ordinary laptop, and the reported frame rate is part of the result,
like the picture. `look.mjs` measures on the built-in graphics chip where there is one. If it says less
than 50, make the scene lighter and measure again; `references/lighting.md` lists what to cut first. Other
heavy programs lower the reading, so if you suspect that, compare with the "before" page measured in the
same minute. If the scene is still slow, say so plainly. Take one `--phone` shot to see that the low tier
(`pickQuality()`) still looks right.

**Opening it.** Browsers refuse to load separate module files from disk, so a page that used to open with a
double-click goes blank once it imports from `./cinematic/`. For a single-file page, and for a new page the
user will simply open, fold the kit in as the last step and check it the way the user will open it:

```bash
node <skill>/scripts/inline.mjs page.html                        # rewrites the page in place
node <skill>/scripts/look.mjs page.html --disk --out <shots>/disk.png
```

Then remove the copied kit folder, since the page no longer needs it. Textures loaded from separate image
files are blocked from disk too, so keep them generated, or embed them as `data:` URLs. Projects with a
bundler do not need any of this.

## Working with the user

Run the stages without stopping, so the user sees a finished result instead of a string of approvals.
Pause only for decisions that are theirs:

- remodelling something
- downloading photo textures or models (generated ones are the default)
- changing the renderer or the `three` version in an existing project

When you finish, show the comparison, and say in plain words what changed in each stage, the vertex count
before and after, the brightness change, the frame rate, any package you added, and anything you would
still improve. Answer in the user's language.

**Offer to reshape what surfaces cannot fix.** A linen texture does not hide a pillow shaped like an egg.
After every upgrade, look at the soft things in the final shot: pillows, bedding, cushions, curtains,
upholstery, clothes. If any are still smooth ovals or stiff sheets, or hover above what they should rest
on, name each one, say what is wrong with it, and end your reply by asking whether to reshape them. Do the
same for a hard object that is too crude to save. Change no shapes until the user says yes, then only the
ones you named. Leave the offer out if every shape holds up, if the scene is stylised on purpose, or if the
user has already turned down reshaping. Being asked to keep the furniture as it is means do not touch it;
it does not mean do not ask.

`references/sources.md` records which ideas come from the source video and papers and which are additions.
