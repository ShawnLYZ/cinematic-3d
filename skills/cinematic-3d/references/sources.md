# Where this comes from

## From the source video

A 4:47 video, "电影级3D", by the creator Big喷菇（AI版）. It supplied the method and the evidence:

- The argument that AI-made 3D fails on surfaces and light, not on simple geometry.
- The stages: default scene, then materials only, then light and camera, with the vertex count unchanged
  (1,447,095 in one scene; within 0.33% in the garage).
- One scratch driving colour, relief and reflection; chipped paint over bare steel; wet and dry floor areas;
  quilt wrinkles, chunky knit and carpet pile.
- Turning off hemisphere and ambient light, then directional warm and cold light, bounce light, occlusion, live
  floor reflections, tone mapping, vignette and grain.
- The measurements: 80% of pixels between brightness 136 and 176 in the flat bedroom; dark pixels from 1.39% to
  60.3% after relighting.
- The two principles credited to cinematographer Roger Deakins: remove false light before adding any, and
  give the virtual camera the response of film and a lens.

The papers it cites:

- Rademacher, Lengyel, Cutrell and Whitted, "Measuring the Perception of Visual Realism in Images", 2001.
- Fleming, Dror and Adelson, "Real-world illumination and the perception of surface reflectance properties", 2003.

## Added while writing this skill

The video describes results but does not show the code for most of them. These parts were written and tested
for this skill, so judge them on their merits:

- All the files in `assets/` and `scripts/`. The video names bounce light but does not show how it is made.
- The choice between renderers, version advice, React Three Fiber recipe, and quality tiers.
- The number ranges and mood recipes in the reference files. They are practical starting points, not research.
- The rules for products and stylised scenes, and when to ask the user.
