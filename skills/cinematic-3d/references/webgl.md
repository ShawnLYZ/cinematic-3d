# Finishing with WebGLRenderer

For existing projects. Keep their renderer and `three` version. `webgl-finish.js` was tested on r160, r170,
r187 and r188.

## Contents
- Choosing the occlusion pass
- Setup
- Without a bundler
- React Three Fiber
- Pitfalls

## Choosing the occlusion pass

| `three` | Use |
| --- | --- |
| r160 to r187 | `GTAOPass` from `three/addons/postprocessing/GTAOPass.js`, no new package |
| r188 and later | `N8AOPass` from `n8ao`, because `GTAOPass`, `SSAOPass`, `SAOPass` and `SSRPass` were removed |

`n8ao` also needs `postprocessing` installed, even with the built-in `EffectComposer`. If npm reports a peer
conflict because `postprocessing` does not list your `three` version yet, `--legacy-peer-deps` installs it;
that combination worked with r188. `createFinish()` runs either one at half
resolution, which looks the same and is much faster (50 against 81 fps in a test bedroom).
Tell the user about any package you add.

## Setup

```js
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';    // or { N8AOPass } from 'n8ao'
import { createFinish, reflectiveFloor } from './cinematic/webgl-finish.js';

const floor = reflectiveFloor(floorMesh);                // wet or polished ground only
const finish = createFinish({
  renderer, scene, camera, quality, AOPass: GTAOPass, floors: [floor],
  ao: { radius: 0.5, strength: 1.2 },
  bloom: { strength: 0.25, radius: 0.6, threshold: 1 },  // or false
  grade: { exposure: 1.2, vignette: 0.3, grain: 0.035 },
});

function animate() { finish.render(); }                  // replaces renderer.render(scene, camera)
addEventListener('resize', () => finish.resize(innerWidth, innerHeight));   // after camera and renderer
```

If the project already has an `EffectComposer`, add the missing passes to it instead of running two. The order
is scene, occlusion, bloom, `OutputPass`, SMAA, film. `OutputPass` does the tone mapping, so anything
that imitates film or a lens belongs after it.

For rooms, add `bounceLight()` from `bounce-light.js` before the finish; `lighting.md` shows how. It was tested on
r160, r170, r186, r187 (React) and r188.

Bloom is stronger in recent versions: the same settings that gave a soft glow on r170 turned hazy on r186. If a
window or lamp fogs the picture, halve `bloom.strength`.

## Without a bundler

Add to the import map: `"three/addons/": "https://cdn.jsdelivr.net/npm/three@<same version>/examples/jsm/"`.
For `n8ao` add these as well:

```json
"n8ao": "https://cdn.jsdelivr.net/npm/n8ao@2.1.2/dist/N8AO.js",
"postprocessing": "https://cdn.jsdelivr.net/npm/postprocessing@6.39.6/build/index.js",
"three/examples/jsm/": "https://cdn.jsdelivr.net/npm/three@<same version>/examples/jsm/"
```

A page that is a single HTML file must keep opening with a double-click, so finish with `scripts/inline.mjs`.

## React Three Fiber

Tested with fiber 9, drei 10, `@react-three/postprocessing` 3 and three r187. Use their components for the
finish, and the kit for surfaces, shadows, beams and floors.

```jsx
function Surface({ kind, ...options }) {
  const key = JSON.stringify(options);
  const made = useMemo(() => surface(kind, JSON.parse(key)), [kind, key]);   // generate once, not every render
  useEffect(() => () => made.dispose(), [made]);
  return <meshStandardMaterial {...made.props} />;
}

function WetFloor({ high }) {
  const mesh = useRef(), mirror = useRef();
  useEffect(() => {
    if (!high) return;
    mirror.current = reflectiveFloor(mesh.current);        // from webgl-finish.js
    return () => { mirror.current.setEnabled(false); mirror.current.dispose(); mirror.current = null; };
  }, [high]);
  useFrame(({ gl, scene, camera }) => mirror.current?.update(gl, scene, camera));
  return <mesh ref={mesh} rotation-x={-Math.PI / 2} receiveShadow>
    <planeGeometry args={[12, 12]} /><Surface kind="concrete" wet={0.4} size={1024} />
  </mesh>;
}

<Canvas shadows="percentage" dpr={[1, high ? 2 : 1.25]} gl={{ antialias: false }}>
  <PerformanceMonitor onDecline={() => setQuality('low')} />
  <Environment resolution={256} environmentIntensity={0.4}>
    <color attach="background" args={['#07090b']} />
    <Lightformer position={[0, 6, -5]} scale={[7, 1.2, 1]} color="#d8e8ff" intensity={6} />
  </Environment>
  {/* scene */}
  <EffectComposer multisampling={0} key={quality}>
    {high && <N8AO aoRadius={0.5} distanceFalloff={1} intensity={3} halfRes />}
    {high && <Bloom mipmapBlur intensity={0.3} luminanceThreshold={1} />}
    <ToneMapping mode={ToneMappingMode.AGX} />
    <SMAA />
    <Vignette offset={0.3} darkness={0.45} />
    <Noise premultiply={false} blendFunction={BlendFunction.OVERLAY} opacity={0.18} />
  </EffectComposer>
</Canvas>
```

- For bounce light, put `<BounceLight />` last inside the scene, so that everything it should see is already mounted:

  ```jsx
  function BounceLight(props) {
    const { gl, scene } = useThree();
    useEffect(() => { const b = bounceLight({ renderer: gl, scene, ...props }); return () => b.dispose(); }, [gl, scene]);
    return null;
  }
  ```

  Models that load later need another `bake()`, or put the component inside the same `<Suspense>`.
- `<EffectComposer>` turns off the renderer's tone mapping, so without `<ToneMapping>` highlights clip. `look.mjs`
  will report "no tone mapping" here; ignore that when the component is present.
- `shadows="percentage"` selects `PCFShadowMap`, which respects `shadow-radius`.
- `<Environment preset="...">` downloads a photo. The `<Lightformer>` version above is generated and needs no
  permission.
- Keep `useFrame` work free of allocations and do not set React state in it.

## Pitfalls

- **See-through canvas over a page** (`alpha: true`, no `scene.background`): this works and the page colour stays
  exact, but bloom is skipped. Use a `ShadowMaterial` plane for the contact shadow, and set `vignette: 0`,
  or the product darkens towards the edges while the page does not.
- `reflectiveFloor()` and `bounceLight()` extend materials through `onBeforeCompile`. They work together in either order and keep
  one that is already there, but code of yours that sets `onBeforeCompile` afterwards would replace them. Set yours first.
- When a composer is active, `antialias: true` on the renderer has no effect. Smoothing comes from the SMAA pass.
- Projects on r152 and earlier use older colour settings (`outputEncoding`) and have no `OutputPass`. Do stages 2
  and 3 there without `webgl-finish.js`, and ask about an upgrade.
