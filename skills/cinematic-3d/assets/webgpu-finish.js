/**
 * webgpu-finish.js - stage 3 for WebGPURenderer (falls back to WebGL 2 by itself). Needs three r188+.
 *
 *   const floor  = reflectiveFloor(floorMesh);                       // optional: wet or polished ground
 *   const finish = createFinish({ renderer, scene, camera, quality });
 *   renderer.setAnimationLoop(() => finish.render());
 *
 * Order: normals + depth -> occlusion (and bounce light) -> beauty -> anti-aliasing -> bloom ->
 * tone mapping -> vignette -> grain. Vignette and grain come after tone mapping because they imitate
 * the lens and the film, not the scene.
 */
import { AgXToneMapping, MeshStandardNodeMaterial, RenderPipeline } from 'three/webgpu';
import {
  Fn, add, builtinAOContext, builtinIndirectDiffuseContext, clamp, float, fract, luminance, mix, mrt, normalView, normalize, pass, positionViewDirection,
  rand, reflector, renderOutput, rtt, screenUV, smoothstep, texture, time, uniform, vec2, vec3, vec4, velocity, velocityViewZ,
} from 'three/tsl';
import { ao as gtao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom as bloomPass } from 'three/addons/tsl/display/BloomNode.js';
import { ssgi } from 'three/addons/tsl/display/SSGINode.js';
import { temporalDenoise } from 'three/addons/tsl/display/DenoiseNode.js';
import { reprojectedBeauty } from 'three/addons/tsl/display/ReprojectedBeautyNode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';

/**
 * quality   'high' | 'low'. Low keeps only tone mapping, vignette and grain.
 * ao        { radius, strength }: radius in metres, about the size of the gaps you want darkened.
 * bounce    light that picks up colour from nearby surfaces. The heaviest effect; high tier only.
 * bloom     { strength, radius, threshold } or false. Threshold 1 means only real light sources glow.
 * grade     { exposure, vignette, grain }, or a toneMapping constant other than AgX.
 *
 * Create the renderer with antialias: false on the high tier; temporal anti-aliasing replaces it.
 */
export function createFinish({ renderer, scene, camera, quality = 'high', ao = {}, bounce = false, bloom = {}, grade = {} }) {
  const { radius = 0.5, strength = 1.2 } = ao;
  const { exposure = 1, vignette = 0.3, grain = 0.035, toneMapping = AgXToneMapping } = grade;
  renderer.toneMapping = toneMapping;
  renderer.toneMappingExposure = exposure;

  const settings = { vignette: uniform(vignette), grain: uniform(grain) };
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false; // renderOutput() below does it, so that grain can come afterwards

  const built = [];
  const beauty = pass(scene, camera);
  built.push(beauty);
  let color = beauty;

  if (quality === 'high') {
    const pre = pass(scene, camera);
    pre.transparent = false;
    pre.setMRT(mrt({ output: normalView, velocity: vec3(velocity, velocityViewZ) }));
    const depth = pre.getTextureNode('depth'), normal = pre.getTextureNode(), motion = pre.getTextureNode('velocity');
    built.push(pre);

    if (bounce) {
      const gi = ssgi(rtt(reprojectedBeauty(beauty, pre)), depth, normal, camera);
      gi.sliceCount.value = 2; gi.stepCount.value = 8; gi.giIntensity.value = bounce === true ? 3 : bounce; gi.aoIntensity.value = strength;
      gi.radius.value = Math.max(2, radius * 6);
      const clean = temporalDenoise(vec4(gi.getGINode().rgb, gi.getAONode().r), { depth, normal, camera, velocity: motion, alpha: true });
      const at = clean.getTextureNode ? clean.getTextureNode().sample(screenUV) : clean;
      beauty.contextNode = builtinIndirectDiffuseContext(vec4(at.rgb, 0), builtinAOContext(at.a));
      built.push(gi, clean);
    } else {
      const occlusion = gtao(depth, normal, camera);
      occlusion.radius.value = radius; occlusion.scale.value = strength; occlusion.resolutionScale = 0.5;
      occlusion.useTemporalFiltering = true; occlusion.samples.value = 8; // few samples: traa() averages them over time
      beauty.contextNode = builtinAOContext(occlusion.getTextureNode().sample(screenUV).r);
      built.push(occlusion);
    }
    color = traa(beauty, depth, motion, camera);
    built.push(color);
  }

  if (bloom && quality === 'high') {
    const glow = bloomPass(color, bloom.strength ?? 0.25, bloom.radius ?? 0.6, bloom.threshold ?? 1);
    color = vec4(color.rgb.add(glow.rgb), color.a); // alpha untouched, so see-through canvases stay see-through
    built.push(glow);
  }

  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const film = Fn(() => {
    const c = renderOutput(color).toVar();
    const falloff = screenUV.sub(0.5).mul(vec2(1.15, 1)).length();
    c.rgb.mulAssign(float(1).sub(smoothstep(0.3, 0.85, falloff).mul(settings.vignette)));
    const noise = rand(screenUV.add(still ? 0.37 : fract(time.mul(7.13)))).sub(0.5);
    const visible = mix(1, 0.35, luminance(c.rgb)); // film grain sits in the shadows and mid-tones
    return vec4(clamp(c.rgb.add(noise.mul(settings.grain).mul(visible).mul(c.a)), 0, 1), c.a); // keeps a see-through canvas see-through
  });
  pipeline.outputNode = film();

  return {
    settings, // settings.vignette.value and settings.grain.value can change live
    render() { pipeline.render(); },
    dispose() { for (const node of built) node.dispose?.(); pipeline.dispose(); },
  };
}

/**
 * Make a flat mesh mirror the scene where its roughness map says it is wet or polished, and stay dry
 * where it is rough. The mesh has to be a plane facing its local +Z (a rotated PlaneGeometry); lay
 * one just above a thick floor. This renders the scene a second time, so use one per view.
 *
 * strength 0..1.5, blur = how fast reflections soften with roughness, wobble = distortion by the
 * normal map, scale = resolution of the mirror image.
 */
export function reflectiveFloor(mesh, { strength = 1, blur = 5, wobble = 0.02, scale = 0.5 } = {}) {
  const old = mesh.material, m = new MeshStandardNodeMaterial();
  for (const key of ['color', 'map', 'normalMap', 'normalScale', 'roughnessMap', 'metalnessMap', 'aoMap', 'roughness', 'metalness', 'envMapIntensity', 'name']) {
    if (old[key] !== undefined && old[key] !== null) m[key] = old[key];
  }
  const mirror = reflector({ resolutionScale: scale, bounces: false, generateMipmaps: true });
  mesh.add(mirror.target); // the target's +Z is the mirror's normal

  const k = uniform(strength);
  m.emissiveNode = Fn(() => {
    const rough = old.roughnessMap ? texture(old.roughnessMap).g.mul(old.roughness) : float(old.roughness);
    const bump = old.normalMap ? texture(old.normalMap).xy.sub(0.5).mul(2) : vec2(0);
    const facing = clamp(normalize(positionViewDirection).dot(normalView), 0, 1);
    const fresnel = mix(0.06, 1, facing.oneMinus().pow(3)); // softer than physical, so puddles read from standing height
    const wet = smoothstep(0.1, 0.55, rough).oneMinus();
    const at = mirror.uvNode.add(bump.mul(wobble)), level = rough.mul(blur);
    const tap = (x, y) => mirror.sample(at.add(vec2(x, y).mul(rough.mul(0.02).add(0.0008)))).level(level).rgb;
    const image = add(tap(0, 0).mul(2), tap(1, 0.4), tap(-0.4, 1), tap(-1, -0.4), tap(0.4, -1)).div(6);
    return image.mul(fresnel).mul(wet).mul(k);
  })();
  mesh.material = m;
  return { strength: k, material: m, dispose() { mirror.dispose?.(); m.dispose(); } };
}
