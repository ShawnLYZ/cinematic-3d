<div align="center">
    <img src="docs/logo.png" alt="cinematic-3d logo" width="200" height="200"/>
    <h1>cinematic-3d</h1>
    <h3><em>Make Three.js scenes look filmed</em></h3>
</div>

An agent skill that makes Three.js and React Three Fiber scenes look filmed instead of AI-generated.

Code-written 3D usually looks fake because of its surfaces and light, not its models. This skill has the agent
fix those in order (surfaces, then light, then camera) and check the picture after each step. It improves
scenes you already have without remodelling them, and builds new ones to the same standard.

## Before and after

### Bedroom

Same models, same 57,009 vertices, same camera.

| Before | After |
| --- | --- |
| ![Flat, evenly lit bedroom](docs/bedroom-before.jpg) | ![The same bedroom with wood, cloth and warm window light](docs/bedroom-after.jpg) |

### Speaker close-up

Woven cover, brushed metal and a soft shadow on the ground.

| Before | After |
| --- | --- |
| ![Speaker that looks like smooth plastic](docs/speaker-before.jpg) | ![The same speaker with a woven cover and a metal ring](docs/speaker-after.jpg) |

### Product page

The background and the colour buttons stay as they were.

| Before | After |
| --- | --- |
| ![Product page with a plain blue speaker](docs/page-harbour-before.jpg) | ![The same page with a woven blue speaker](docs/page-harbour-after.jpg) |
| ![Product page with a plain sand speaker](docs/page-sand-before.jpg) | ![The same page with a woven sand speaker](docs/page-sand-after.jpg) |

### Underground garage

A new scene, built from a written request with no starting file.

| Shapes only | Finished |
| --- | --- |
| ![Grey shapes of a garage and two cars](docs/garage-shapes.jpg) | ![The finished garage at night with a wet, reflective floor](docs/garage-final.jpg) |

### Ramen counter

A new scene with no starting file, shown after each step.

| 1. Shapes | 2. Surfaces |
| --- | --- |
| ![Grey shapes of a ramen bowl, a cup and chopsticks on a counter](docs/ramen-shapes.jpg) | ![The same counter with wood, glaze and food colours in flat light](docs/ramen-surfaces.jpg) |

| 3. Light | 4. Finish |
| --- | --- |
| ![The counter at night under one warm lamp](docs/ramen-light.jpg) | ![The finished counter with steam, glow and rain on the window](docs/ramen-finish.jpg) |

### Street

Same buildings, same cameras.

| Before | After |
| --- | --- |
| ![Shopping street in flat daylight, like plastic](docs/street-before.jpg) | ![The same street on a rainy night with lights in the puddles](docs/street-night.jpg) |
| ![Street corner in flat daylight](docs/street-corner-before.jpg) | ![The same corner at night under a lit cinema sign](docs/street-corner-night.jpg) |

The same street an hour before sunset, and the arcade round the corner:

| | |
| --- | --- |
| ![The street in low golden sun with long shadows](docs/street-sunset.jpg) | ![Neon arcade and flower shop beside a wet road](docs/street-arcade.jpg) |

### Watch page

The layout, the text and the strap buttons stay as they were.

| Before | After |
| --- | --- |
| ![Product page with a flat grey watch](docs/watch-before.jpg) | ![The same page with a brushed steel watch and a leather strap](docs/watch-after.jpg) |

| | |
| --- | --- |
| ![Close-up of the blue dial catching the light](docs/watch-dial.jpg) | ![Close-up of the leather grain and stitching](docs/watch-strap.jpg) |

### Record player

The light stays in place on the grooves while the record turns.

| Before | After |
| --- | --- |
| ![Record player in plain colours](docs/record-player-before.jpg) | ![The same record player in walnut and metal under a warm lamp](docs/record-player-after.jpg) |

| | |
| --- | --- |
| ![Close-up of light on the vinyl grooves](docs/record-player-vinyl.jpg) | ![The record player from the side, with a shelf of records](docs/record-player-side.jpg) |

Nothing in the ramen, street, watch and record player scenes was downloaded. The leather, the dial and the vinyl
grooves are not in the skill's kit: the agent wrote them for these scenes.

## Install

### Any agent: `skills` command (recommended)

```bash
npx skills add ShawnLYZ/cinematic-3d
```

This uses the open [`skills`](https://github.com/vercel-labs/skills) command. It finds
`skills/cinematic-3d/SKILL.md` in this repo and installs it for the agents you choose (Claude Code, Codex,
Cursor and others). Useful options:

```bash
npx skills add ShawnLYZ/cinematic-3d -g              # install for your user, in every project
npx skills add ShawnLYZ/cinematic-3d -a claude-code  # install for one specific agent
```

### Claude Code plugin

Run inside Claude Code:

```
/plugin marketplace add ShawnLYZ/cinematic-3d
/plugin install cinematic-3d@cinematic-3d
```

### Codex plugin

```bash
codex plugin marketplace add ShawnLYZ/cinematic-3d
```

Then open `/plugins` in Codex and install `cinematic-3d`.

### Manual install

Copy the `skills/cinematic-3d` folder into your agent's skills directory:

| Agent | Per project | For every project |
| --- | --- | --- |
| Claude Code | `.claude/skills/cinematic-3d/` | `~/.claude/skills/cinematic-3d/` |
| Codex and other agents | `.agents/skills/cinematic-3d/` | `~/.agents/skills/cinematic-3d/` |

```bash
git clone https://github.com/ShawnLYZ/cinematic-3d.git
mkdir -p ~/.claude/skills
cp -r cinematic-3d/skills/cinematic-3d ~/.claude/skills/
```

**Requirements:** a coding agent that supports skills, Node.js with npm, and Chrome, Edge or Chromium for the
screenshots.

## Use

Ask in your own words, and the skill starts when the request fits:

- "This bedroom looks like plastic. Make it look like a real photo."
- "Build an underground car park at night with a wet floor in Three.js."
- "Make this product viewer look more expensive, but keep our colours."

In Claude Code you can also type `/cinematic-3d`, or `/cinematic-3d:cinematic-3d` if you installed the plugin.

The agent shows you before and after pictures, with the brightness, vertex count and frame rate. It asks first
if it wants to reshape a model, download textures, or change your renderer or `three` version.

For drawn, painted or cartoon looks, use the companion skill [`stylized-3d`](https://github.com/ShawnLYZ/stylized-3d).

## What is inside

The skill is in `skills/cinematic-3d/`:

| Path | Contents |
| --- | --- |
| `SKILL.md` | The instructions the agent follows |
| `references/` | Details on materials, lighting, WebGPU and WebGL, and where the ideas come from |
| `assets/surface-maps.js` | Generated surfaces such as painted metal, concrete, wood, fabric and carpet |
| `assets/light-rig.js` | Soft shadows, reflections made from your own lights, light beams, quality tiers |
| `assets/bounce-light.js` | Light that bounces off walls and through windows (`WebGLRenderer`) |
| `assets/webgl-finish.js`, `assets/webgpu-finish.js` | Contact shading, wet floors, bloom, tone mapping, vignette and grain |
| `scripts/look.mjs` | Takes screenshots and measures a scene |
| `scripts/inline.mjs` | Folds everything into one HTML page that opens with a double-click |
| `evals/` | Three test tasks for checking the skill |

The rest of the repo is for installing it: `.claude-plugin/` for Claude Code, and `.codex-plugin/` and
`.agents/plugins/` for Codex. `docs/` holds the icon and the pictures on this page.

The first time `look.mjs` runs, it installs `puppeteer-core` into your system's temporary folder. It never adds
anything to your project.

## Compatibility

- Three.js r160 to r188 with `WebGLRenderer`, and r188 or later with `WebGPURenderer`
- React Three Fiber 9
- Not for Unity, Unreal, Blender or Babylon.js, 3D charts, or CSS-only 3D effects

## Credits

The method comes from a video on cinematic 3D and the research papers it cites, credited in
[`references/sources.md`](skills/cinematic-3d/references/sources.md). That file also lists what was added for
this skill, including all the code.

## License

[MIT](LICENSE)
