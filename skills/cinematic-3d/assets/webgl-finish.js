/**
 * webgl-finish.js - stage 3 for WebGLRenderer with EffectComposer. For existing projects.
 *
 *   import { N8AOPass } from 'n8ao';                                            // any version, needed on r188+
 *   import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';         // or this, up to r187
 *
 *   const floor  = reflectiveFloor(floorMesh);                                  // optional
 *   const finish = createFinish({ renderer, scene, camera, AOPass: N8AOPass, floors: [floor], quality });
 *   renderer.setAnimationLoop(() => finish.render());
 *   addEventListener('resize', () => { ...camera and renderer...; finish.resize(innerWidth, innerHeight); });
 *
 * Order: scene -> occlusion -> bloom -> tone mapping -> anti-aliasing -> vignette and grain.
 */
import { AgXToneMapping, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, MathUtils, Vector2, WebGLRenderTarget } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { Reflector } from 'three/addons/objects/Reflector.js';

const FilmShader = {
  uniforms: { tDiffuse: { value: null }, uVignette: { value: 0.3 }, uGrain: { value: 0.035 }, uTime: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uVignette, uGrain, uTime; varying vec2 vUv;
    float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    void main() {
      vec4 source = texture2D(tDiffuse, vUv);
      vec3 c = source.rgb;
      c *= 1.0 - smoothstep(0.3, 0.85, length((vUv - 0.5) * vec2(1.15, 1.0))) * uVignette;
      float noise = hash(gl_FragCoord.xy + floor(uTime * 24.0) * 37.0) - 0.5;
      c += noise * uGrain * mix(1.0, 0.35, dot(c, vec3(0.2126, 0.7152, 0.0722))) * source.a;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), source.a); // keeps a see-through canvas see-through
    }`,
};

/**
 * quality   'high' | 'low'. Low drops occlusion, bloom and mirrors; tone mapping, vignette and grain stay.
 * AOPass    N8AOPass or GTAOPass. Passed in so this file does not force a dependency on you.
 * ao        { radius, strength }: radius in metres, about the size of the gaps you want darkened.
 * bloom     { strength, radius, threshold } or false. Threshold 1 means only real light sources glow.
 * grade     { exposure, vignette, grain, toneMapping }
 */
export function createFinish({ renderer, scene, camera, AOPass = null, quality = 'high', floors = [], ao = {}, bloom = {}, grade = {} }) {
  const { radius = 0.5, strength = 1.2 } = ao;
  renderer.toneMapping = grade.toneMapping ?? AgXToneMapping; // OutputPass reads these two from the renderer
  renderer.toneMappingExposure = grade.exposure ?? 1;

  const size = renderer.getSize(new Vector2()), high = quality === 'high';
  // Multisampling every buffer in the chain is expensive; the high tier smooths edges with SMAA instead.
  const composer = new EffectComposer(renderer, new WebGLRenderTarget(size.x, size.y, { type: HalfFloatType, samples: high ? 0 : 4 }));
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(size.x, size.y);

  const useAO = high && AOPass, occlusion = useAO ? new AOPass(scene, camera, size.x, size.y) : null;
  const replacesRender = !!occlusion?.configuration; // N8AOPass draws the scene itself, GTAOPass does not
  if (!replacesRender) composer.addPass(new RenderPass(scene, camera));
  if (occlusion) {
    if (replacesRender) Object.assign(occlusion.configuration, { aoRadius: radius, distanceFalloff: 1, intensity: strength * 2.5, halfRes: true, aoSamples: 12, denoiseSamples: 6, gammaCorrection: false });
    else {
      // Half resolution: occlusion is soft anyway, and this is the most expensive pass.
      const setSize = occlusion.setSize.bind(occlusion);
      occlusion.setSize = (width, height) => setSize(Math.ceil(width / 2), Math.ceil(height / 2));
      occlusion.updateGtaoMaterial({ radius, scale: strength, samples: 10 });
      occlusion.blendIntensity = 1;
      // The pass draws every mesh as if it were solid, so a light beam would darken the floor and walls around it.
      // So would a picture used as the sky: before r175 this pass sees it as a solid sheet at the centre of the scene.
      const draw = occlusion.render.bind(occlusion);
      occlusion.render = (...args) => {
        const hidden = [], sky = scene.background;
        if (sky?.isTexture) scene.background = null;
        scene.traverse((o) => { if (o.visible && (o.userData.effect || o.isSprite)) { o.visible = false; hidden.push(o); } });
        try { draw(...args); } finally { scene.background = sky; for (const o of hidden) o.visible = true; }
      };
    }
    composer.addPass(occlusion);
  }
  // Before r188 the bloom pass fills in the empty parts of a see-through canvas, hiding the page behind it.
  const seeThrough = !scene.background && renderer.getClearAlpha() < 1;
  if (bloom && high && !seeThrough) composer.addPass(new UnrealBloomPass(size.clone(), bloom.strength ?? 0.25, bloom.radius ?? 0.6, bloom.threshold ?? 1));
  composer.addPass(new OutputPass());
  if (high) composer.addPass(new SMAAPass());
  const film = new ShaderPass(FilmShader);
  film.uniforms.uVignette.value = grade.vignette ?? 0.3;
  film.uniforms.uGrain.value = grade.grain ?? 0.035;
  composer.addPass(film);

  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  for (const f of floors) f.setEnabled(high);
  return {
    composer, film: film.uniforms,
    render() {
      if (high) for (const f of floors) f.update(renderer, scene, camera);
      if (!still) film.uniforms.uTime.value = performance.now() / 1000;
      composer.render();
    },
    resize(width, height) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(width, height); },
    dispose() { for (const p of composer.passes) p.dispose?.(); composer.dispose(); },
  };
}

/**
 * Make a flat mesh mirror the scene where its roughness map says it is wet or polished, and stay dry
 * where it is rough. The mesh has to be a PlaneGeometry facing its local +Z; lay one just above a
 * thick floor. This renders the scene a second time, so use one per view.
 *
 * It extends the mesh's own MeshStandardMaterial and keeps an onBeforeCompile that is already there.
 */
export function reflectiveFloor(mesh, { strength = 1, blur = 5, wobble = 0.02, scale = 0.5 } = {}) {
  const dpr = Math.min(devicePixelRatio, 2);
  const side = (v) => MathUtils.ceilPowerOfTwo(v * dpr * scale); // mipmaps blur evenly at power-of-two sizes
  const mirror = new Reflector(mesh.geometry, { textureWidth: side(innerWidth), textureHeight: side(innerHeight), clipBias: 0.001 });
  const image = mirror.getRenderTarget().texture;
  image.generateMipmaps = true; image.minFilter = LinearMipmapLinearFilter; image.magFilter = LinearFilter;

  const uniforms = {
    tMirror: { value: image }, uMirrorMatrix: mirror.material.uniforms.textureMatrix,
    uMirrorK: { value: strength }, uMirrorBlur: { value: blur }, uMirrorWobble: { value: wobble },
  };
  const before = mesh.material.onBeforeCompile, key = `${mesh.material.customProgramCacheKey()}|mirror`;
  mesh.material.customProgramCacheKey = () => key;
  mesh.material.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 uMirrorMatrix; varying vec4 vMirror;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMirror = uMirrorMatrix * vec4(position, 1.0);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tMirror; uniform float uMirrorK, uMirrorBlur, uMirrorWobble; varying vec4 vMirror;')
      .replace('#include <emissivemap_fragment>', /* glsl */`#include <emissivemap_fragment>
      {
        vec2 at = vMirror.xy / vMirror.w;
        #ifdef USE_NORMALMAP_TANGENTSPACE
          at += (texture2D(normalMap, vNormalMapUv).xy * 2.0 - 1.0) * uMirrorWobble;
        #endif
        float lod = roughnessFactor * uMirrorBlur, r = roughnessFactor * 0.02 + 0.0008;
        vec3 image = textureLod(tMirror, at, lod).rgb * 2.0 + textureLod(tMirror, at + r * vec2(1.0, 0.4), lod).rgb + textureLod(tMirror, at + r * vec2(-0.4, 1.0), lod).rgb
                   + textureLod(tMirror, at + r * vec2(-1.0, -0.4), lod).rgb + textureLod(tMirror, at + r * vec2(0.4, -1.0), lod).rgb;
        float facing = clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0);
        float fresnel = mix(0.06, 1.0, pow(1.0 - facing, 3.0)); // softer than physical, so puddles read from standing height
        float wet = 1.0 - smoothstep(0.1, 0.55, roughnessFactor);
        totalEmissiveRadiance += image / 6.0 * fresnel * wet * uMirrorK;
      }`);
  };
  mesh.material.needsUpdate = true;

  return {
    strength: uniforms.uMirrorK,
    setEnabled(on) { uniforms.uMirrorK.value = on ? strength : 0; },
    update(renderer, scene, camera) {
      mesh.updateWorldMatrix(true, false);
      camera.updateMatrixWorld();
      mirror.matrixWorld.copy(mesh.matrixWorld);
      const shown = mesh.visible;
      mesh.visible = false;
      mirror.onBeforeRender(renderer, scene, camera);
      mesh.visible = shown;
    },
    dispose() { mirror.dispose(); },
  };
}
