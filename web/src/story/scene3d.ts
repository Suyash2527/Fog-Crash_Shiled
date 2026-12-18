// The pinned /story scene in three.js: the Blender models (public/models) on an endless road,
// lit by the night HDRI rendered in Blender, driven entirely by scroll progress p.
// Loaded lazily; if it fails the SVG strip and the chapter text still tell the story.
import * as THREE from 'three'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'
import { driverBraking, driverKm, fogAmount, overview, reveal, TRUCK_KM, truckBraking, ZONE_FROM_KM, zoneDrawn } from './chapters'

export type StoryScene = { setProgress: (p: number) => void; resize: () => void; dispose: () => void }

const TILE = 60 // metres per road.glb tile
const TILES = 32
const LANE_Z = [-4.25, -7.75, -11.25] // our carriageway (keep left, travelling +X)
const ONCOMING_Z = [4.25, 7.75, 11.25]
const INK = new THREE.Color('#121314')
const FOG_TINT = new THREE.Color('#1A1F26')

export async function createStoryScene(canvas: HTMLCanvasElement): Promise<StoryScene> {
  // Cap the pixel ratio: a full-viewport scene at DPR 2 is four times the fragments for little gain
  // under fog. Antialias only where the ratio is 1, where edges would otherwise shimmer.
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: dpr < 1.25, powerPreference: 'high-performance', stencil: false })
  renderer.setPixelRatio(dpr)
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.85
  renderer.outputColorSpace = THREE.SRGBColorSpace

  const scene = new THREE.Scene()
  scene.background = INK.clone()
  scene.fog = new THREE.FogExp2(INK.clone(), 0.004)
  const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 4000)

  const draco = new DRACOLoader().setDecoderPath('/draco/')
  const gltf = new GLTFLoader().setDRACOLoader(draco)
  const base = '/models/'
  const [road, car, truck, gantry, hdr] = await Promise.all([
    gltf.loadAsync(base + 'road.glb'),
    gltf.loadAsync(base + 'car.glb'),
    gltf.loadAsync(base + 'truck.glb'),
    gltf.loadAsync(base + 'gantry.glb'),
    new HDRLoader().loadAsync(base + 'night.hdr'),
  ])
  const pmrem = new THREE.PMREMGenerator(renderer)
  hdr.mapping = THREE.EquirectangularReflectionMapping
  scene.environment = pmrem.fromEquirectangular(hdr).texture
  scene.environmentIntensity = 0.6
  hdr.dispose()
  pmrem.dispose()
  draco.dispose()

  // Endless road: tiles are recycled around the camera; lamps carry a warm point light each.
  const tiles: THREE.Object3D[] = []
  for (let i = 0; i < TILES; i++) {
    const t = road.scene.clone()
    scene.add(t)
    tiles.push(t)
  }
  const lampLights: THREE.PointLight[] = []
  for (let i = 0; i < 4; i++) {
    const l = new THREE.PointLight('#F2A33A', 34, 36, 1.8)
    scene.add(l)
    lampLights.push(l)
  }

  // Emissive materials we drive from the timeline.
  const findMat = (root: THREE.Object3D, name: string) => {
    let found: THREE.MeshStandardMaterial | null = null
    root.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined
      if (m && m.name === name) found = m
    })
    return found as THREE.MeshStandardMaterial | null
  }

  const me = car.scene
  const myBrake = findMat(me, 'brake_light')?.clone() ?? null
  if (myBrake) me.traverse((o) => { const m = o as THREE.Mesh; if ((m.material as THREE.Material)?.name === 'brake_light') m.material = myBrake })
  const myPaint = findMat(me, 'car_paint')
  if (myPaint) {
    myPaint.metalness = 0.25 // the hero car should read as pale silver under sodium light, not a dark mirror
    myPaint.roughness = 0.35
  }
  scene.add(me)
  const headBeam = new THREE.SpotLight('#FFE8C2', 260, 90, 0.38, 0.6, 1.6)
  headBeam.position.set(2.2, 0.7, 0)
  headBeam.target.position.set(30, 0, 0)
  headBeam.name = 'beam'
  me.add(headBeam, headBeam.target)

  // Light in fog: a soft cone of scattered light ahead of the headlights, and a glow around every
  // lamp head. Both are cheap additive shapes whose strength follows the fog, which is what makes
  // fog read as fog at night: the air itself lights up.
  const beamMat = new THREE.ShaderMaterial({
    uniforms: { uStrength: { value: 0 } },
    vertexShader:
      'varying vec2 vUv; varying float vFacing; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position,1.0); vFacing = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz))); gl_Position = projectionMatrix * mv; }',
    fragmentShader:
      'uniform float uStrength; varying vec2 vUv; varying float vFacing; void main(){ float along = vUv.y; float a = pow(along, 1.6) * smoothstep(1.0, 0.8, along) * pow(vFacing, 2.5) * uStrength; gl_FragColor = vec4(1.0, 0.93, 0.80, a); }',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
  })
  const beamGeo = new THREE.CylinderGeometry(1.1, 6, 24, 24, 1, true)
  beamGeo.rotateZ(Math.PI / 2) // point along +x; uv.y now runs from the far end (0) to the lamp (1)
  beamGeo.scale(1, 0.4, 1) // flattened: a wash of light over the road, not a searchlight
  beamGeo.translate(2.2 + 12, 0.9, 0)
  const beam = new THREE.Mesh(beamGeo, beamMat)
  beam.frustumCulled = false
  beam.name = 'beam'
  me.add(beam)

  const glowTex = (() => {
    const c = document.createElement('canvas')
    c.width = c.height = 128
    const g = c.getContext('2d')!
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64)
    r.addColorStop(0, 'rgba(255,214,150,1)')
    r.addColorStop(0.18, 'rgba(242,163,58,0.55)')
    r.addColorStop(0.5, 'rgba(242,163,58,0.12)')
    r.addColorStop(1, 'rgba(242,163,58,0)')
    g.fillStyle = r
    g.fillRect(0, 0, 128, 128)
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    return t
  })()
  const halos: THREE.Sprite[] = []
  for (let i = 0; i < 24; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }))
    scene.add(s)
    halos.push(s)
  }

  const lorry = truck.scene
  const lorryBrake = findMat(lorry, 'brake_light')
  const lorryGlow = new THREE.PointLight('#FF3B30', 0, 18, 2)
  lorryGlow.position.set(-5.5, 1.2, 0)
  lorry.add(lorryGlow)
  scene.add(lorry)

  const sign = gantry.scene
  scene.add(sign)

  // Other traffic: same-direction cars and oncoming headlights, positioned relative to the driver.
  const paints = ['#3B4450', '#8A9099', '#20262E', '#5E6670']
  const traffic = [0, 1, 2, 3].map((i) => {
    const c = car.scene.clone(true)
    c.children.filter((o) => o.name === 'beam').forEach((o) => c.remove(o)) // only the driver's car lights the fog
    const paint = findMat(c, 'car_paint')?.clone()
    if (paint) {
      paint.color.set(paints[i])
      c.traverse((o) => { const m = o as THREE.Mesh; if ((m.material as THREE.Material)?.name === 'car_paint') m.material = paint })
    }
    scene.add(c)
    return c
  })
  const oncoming = [0, 1, 2].map(() => {
    const c = car.scene.clone(true)
    c.children.filter((o) => o.name === 'beam').forEach((o) => c.remove(o)) // only the driver's car lights the fog
    c.rotation.y = Math.PI
    scene.add(c)
    return c
  })

  // The danger zone: a hazard-red strip on our carriageway, drawn back from the truck. It ignores
  // fog on purpose: the driver cannot see the stop, but the system can.
  const zoneMat = new THREE.MeshBasicMaterial({ color: '#FF3B30', transparent: true, opacity: 0.18, fog: false, depthWrite: false })
  const zone = new THREE.Mesh(new THREE.PlaneGeometry(1, 11.5), zoneMat)
  zone.rotation.x = -Math.PI / 2
  zone.position.y = 0.03
  scene.add(zone)
  const zoneEdgeMat = new THREE.MeshBasicMaterial({ color: '#FF3B30', fog: false })
  const zoneEdge = new THREE.Mesh(new THREE.PlaneGeometry(0.35, 11.5), zoneEdgeMat)
  zoneEdge.rotation.x = -Math.PI / 2
  zoneEdge.position.y = 0.04
  scene.add(zoneEdge)

  let progress = 0
  let raf = 0
  let dirty = true

  function layout(p: number) {
    const km = driverKm(p)
    const x = km * 1000 // world metres along the road
    me.position.set(x, 0, LANE_Z[1])

    // Road tiles and lamp lights recycle around the driver.
    const up = overview(p)
    const centre = x + (TRUCK_KM * 1000 - 700 - x) * up // in the overview the road is laid around the zone
    const first = Math.floor((centre - TILE * (3 + up * 13)) / TILE) * TILE
    tiles.forEach((tile, i) => tile.position.set(first + i * TILE, 0, 0))
    const lampFirst = Math.floor((x - 30) / 30) * 30 + 15
    lampLights.forEach((l, i) => l.position.set(lampFirst + (i - 1) * 30, 10.2, 0))

    const fog = fogAmount(p)
    const fogObj = scene.fog as THREE.FogExp2
    fogObj.density = (0.004 + fog * 0.045) * (1 - 0.72 * reveal(p)) * (1 - 0.985 * up)
    fogObj.color.copy(INK).lerp(FOG_TINT, fog)
    ;(scene.background as THREE.Color).copy(fogObj.color)
    lampLights.forEach((l) => (l.intensity = 34 - fog * 12))
    beamMat.uniforms.uStrength.value = (0.1 + fog * 0.7) * (1 - up)
    const density = fogObj.density
    halos.forEach((h, i) => {
      const lx = lampFirst + (Math.floor(i / 2) - 1) * 30
      h.position.set(lx, 10.85, i % 2 ? 2.55 : -2.55)
      const d = Math.max(0, lx - camera.position.x)
      const size = 3 + fog * 9
      h.scale.set(size, size, 1)
      const m = h.material as THREE.SpriteMaterial
      m.opacity = (0.35 + fog * 0.55) * Math.exp(-d * density * 0.9) * (1 - up)
    })
    scene.environmentIntensity = 0.6 + up * 2.4

    // Truck stands at km 127 once braked; before that it drives ahead at 60 to 0 km/h.
    const brake = truckBraking(p)
    const truckX = TRUCK_KM * 1000 - (1 - brake) * 140
    lorry.position.set(truckX, 0, LANE_Z[1])
    if (lorryBrake) lorryBrake.emissiveIntensity = 2 + brake * 14
    lorryGlow.intensity = brake * 40

    sign.position.set(126.25 * 1000, 0, -1.2) // spans our carriageway; the sign already faces -X

    // Traffic: drifts relative to the driver, leaves before the queue.
    const flowing = 1 - Math.min(1, Math.max(0, (p - 0.55) / 0.15))
    traffic.forEach((c, i) => {
      const lane = LANE_Z[[0, 2, 0, 2][i]]
      const rel = [24, -18, 60, 38][i] + (1 - flowing) * 400
      c.position.set(x + rel, 0, lane)
      c.visible = flowing > 0.02
    })
    oncoming.forEach((c, i) => {
      const span = 400
      const rel = ((((-x * 2 - i * 137) % span) + span) % span) - 120
      c.position.set(x + rel, 0, ONCOMING_Z[i])
    })

    // Zone draws back from the truck towards ZONE_FROM_KM.
    const drawn = zoneDrawn(p)
    const len = Math.max(0.001, (TRUCK_KM - ZONE_FROM_KM) * 1000 * drawn)
    zone.scale.x = len
    zone.position.set(TRUCK_KM * 1000 - len / 2, 0.08 + up * 0.6, -7.75)
    zoneEdge.position.set(TRUCK_KM * 1000 - len, 0.1 + up * 0.6, -7.75)
    zoneEdge.scale.x = 1 + up * 20
    zone.visible = zoneEdge.visible = drawn > 0
    zoneMat.opacity = 0.12 + up * 0.22

    if (myBrake) myBrake.emissiveIntensity = 3 + driverBraking(p) * 16

    // Chase camera, low and close; chapter 4 lifts to a high view down the road so the zone can be
    // seen drawing back through the fog, then drops back behind the car for the stop.
    const chase = new THREE.Vector3(x - 11 - fog * 2, 3.4 + fog * 1.4, LANE_Z[1] + 2.6)
    const chaseAt = new THREE.Vector3(x + 26, 1.2, LANE_Z[1] - 3.2)
    const high = new THREE.Vector3(TRUCK_KM * 1000 - 1500, 300, -330)
    const highAt = new THREE.Vector3(TRUCK_KM * 1000 - 420, 0, LANE_Z[1] + 55)
    camera.position.copy(chase.lerp(high, up))
    camera.lookAt(chaseAt.lerp(highAt, up))
  }

  // Render on demand: only when progress or size changed and the canvas is on screen.
  let visible = true
  const io = new IntersectionObserver(([e]) => {
    visible = e.isIntersecting
    if (visible) dirty = true
  })
  io.observe(canvas)

  // Adaptive resolution: if back-to-back frames run slow while scrolling, step the pixel ratio
  // down (1.5 -> 1 -> 0.75) so the scroll stays fluid on integrated GPUs.
  const steps = [dpr, 1, 0.75].filter((v, i, a) => v <= dpr && a.indexOf(v) === i)
  let step = 0
  let lastRender = 0
  const slow: number[] = []

  function frame(now: number) {
    raf = requestAnimationFrame(frame)
    if (!dirty || !visible || document.hidden) return
    layout(progress)
    renderer.render(scene, camera)
    dirty = false
    const gap = now - lastRender
    lastRender = now
    if (gap > 0 && gap < 100) {
      slow.push(gap)
      if (slow.length >= 24) {
        const sorted = [...slow].sort((a, b) => a - b)
        if (sorted[12] > 22 && step < steps.length - 1) {
          step++
          renderer.setPixelRatio(steps[step])
          resize()
        }
        slow.length = 0
      }
    }
  }

  function resize() {
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.fov = w / h < 0.8 ? 58 : 42
    camera.updateProjectionMatrix()
    dirty = true
  }

  const ro = new ResizeObserver(resize)
  ro.observe(canvas)
  // Compile every shader up front (zone and brake materials included) so the first scroll into
  // the scene does not hitch on shader compilation.
  zone.visible = zoneEdge.visible = true
  layout(0)
  zone.visible = zoneEdge.visible = true
  await renderer.compileAsync(scene, camera)
  resize()
  raf = requestAnimationFrame(frame)

  return {
    setProgress(p) {
      if (p === progress) return
      progress = p
      dirty = true
    },
    resize,
    dispose() {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      renderer.dispose()
      scene.traverse((o) => {
        const m = o as THREE.Mesh
        m.geometry?.dispose()
      })
    },
  }
}
