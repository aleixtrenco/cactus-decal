// Fits template pieces onto a real model's plastics automatically.
//
// The model is rendered from the right side with its graphics surfaces
// (the "livery" material, or everything that can carry decals) in white and
// the rest in black. Each main piece is then moved, scaled and rotated to
// cover as much white as possible while spilling as little as possible onto
// black or onto pieces already placed.

import * as THREE from 'three'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { WORLD } from './graphics'
import { apply, resolveModel, mul6, pieceToWorld, type BikeTemplate, type M6, type ModelSetup, type Role, type TemplatePiece } from './templates'
import { fitModel, isDecalSurface } from '../three/RealBike'

const MW = 600
const MH = 300
const { x0, x1, y0, y1 } = WORLD

export async function liveryMask(setup: ModelSetup) {
  const loader = new GLTFLoader()
  const draco = new DRACOLoader()
  draco.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.186.0/examples/jsm/libs/draco/gltf/')
  loader.setDRACOLoader(draco)
  loader.setMeshoptDecoder(MeshoptDecoder)
  const gltf = await loader.loadAsync(await resolveModel(setup.url))
  fitModel(gltf.scene, setup)
  const decal = isDecalSurface(gltf.scene)
  gltf.scene.traverse((o) => {
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    const on = [m.material].flat().some((mat) => decal(m, mat))
    m.material = new THREE.MeshBasicMaterial({ color: on ? '#ffffff' : '#000000', side: THREE.DoubleSide })
  })
  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#000000')
  scene.add(gltf.scene)
  const cam = new THREE.OrthographicCamera(x0, x1, y1, y0, 0.01, 6)
  cam.position.set(0, 0, 3)
  cam.lookAt(0, 0, 0)
  const r = new THREE.WebGLRenderer({ preserveDrawingBuffer: true })
  r.setSize(MW, MH, false)
  r.render(scene, cam)
  const c = Object.assign(document.createElement('canvas'), { width: MW, height: MH })
  const ctx = c.getContext('2d')!
  ctx.drawImage(r.domElement, 0, 0)
  r.dispose()
  draco.dispose()
  const px = ctx.getImageData(0, 0, MW, MH).data
  const mask = new Uint8Array(MW * MH)
  for (let i = 0; i < mask.length; i++) mask[i] = px[i * 4] > 128 ? 1 : 0
  return mask
}

// Rasterises a world-space polygon into the mask grid.
function makeRaster() {
  const c = Object.assign(document.createElement('canvas'), { width: MW, height: MH })
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  return (poly: [number, number][]) => {
    ctx.clearRect(0, 0, MW, MH)
    ctx.beginPath()
    poly.forEach(([x, y], i) => {
      const px = ((x - x0) / (x1 - x0)) * MW
      const py = (1 - (y - y0) / (y1 - y0)) * MH
      if (i) ctx.lineTo(px, py)
      else ctx.moveTo(px, py)
    })
    ctx.closePath()
    ctx.fill()
    return ctx.getImageData(0, 0, MW, MH).data
  }
}

function transformAround(m: M6, c: [number, number], dx: number, dy: number, k: number, rot: number): M6 {
  const cs = Math.cos(rot) * k
  const sn = Math.sin(rot) * k
  const t: M6 = [cs, sn, -sn, cs, c[0] - cs * c[0] + sn * c[1] + dx, c[1] - sn * c[0] - cs * c[1] + dy]
  return mul6(t, m)
}

// The shroud first: it sets the scale every other piece shares (they all come
// from the same cut file, so they keep their real size relative to it).
const ORDER: Role[] = ['shroud', 'sidePlate', 'rearFender', 'frontFender']
// How far a piece may differ from that shared scale.
const SCALE_SLACK = 0.08

const scaleOf = (m: M6) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]))

// `forkGuardsOnly`: keep the main pieces where they are and only fit the
// fork guards.
export async function autoPlace(t: BikeTemplate, { forkGuardsOnly = false } = {}): Promise<BikeTemplate> {
  if (!t.model) return t
  const mask = await liveryMask(t.model)
  const claimed = new Uint8Array(MW * MH)
  const raster = makeRaster()
  // Trim pieces placed by hand in Admin keep their place.
  const pieces = t.pieces.map((p) => ({ ...p }))
  const targets = ORDER.flatMap((r) => pieces.filter((p) => p.role === r && p.side === 'right' && p.parent === undefined))
  // World units per template unit, once the shroud is placed.
  let shared: number | null = null

  // Finds the best place for one piece; `free` lets it change size freely.
  // `prior`: how strongly a main piece is kept near its usual place on a
  // dirt bike (where it starts), so similar shapes don't swap places.
  const fit = (p: TemplatePiece, base: M6, opts: { free: boolean; area?: (i: number) => boolean; start?: [number, number][]; prior?: number; badWeight?: number }) => {
    const c = apply(base, [p.bbox.x + p.bbox.w / 2, p.bbox.y + p.bbox.h / 2])
    const k0 = shared ? Math.log(shared / scaleOf(base)) : 0
    const clampK = (k: number) => (opts.free || shared === null ? k : Math.max(k0 - SCALE_SLACK, Math.min(k0 + SCALE_SLACK, k)))
    const score = (v: number[]) => {
      const img = raster(p.outline.map((q) => apply(transformAround(base, c, v[0], v[1], Math.exp(clampK(v[2])), v[3]), q)))
      let good = 0
      let bad = 0
      for (let i = 0; i < mask.length; i++) {
        if (img[i * 4 + 3] < 128) continue
        if (mask[i] && !claimed[i] && (!opts.area || opts.area(i))) good++
        else bad++
      }
      const pen = opts.prior ? opts.prior * (v[0] ** 2 + v[1] ** 2 + 0.5 * v[3] ** 2) * (good + bad) : 0
      return { s: good - (opts.badWeight ?? 2.5) * bad - pen, good, bad }
    }
    let best = [...(opts.start?.[0] ?? [0, 0]), k0, 0]
    let bestS = score(best).s
    const ks = opts.free || shared === null ? [-0.3, -0.15, 0, 0.15, 0.3] : [k0]
    const starts = opts.start ?? [[0, 0]]
    const rots = opts.start ? [-0.6, -0.3, 0, 0.3, 0.6] : [0]
    for (const [sx, sy] of starts)
      for (const k of ks)
        for (const r of rots)
          for (let dx = -0.4; dx <= 0.4001; dx += 0.08)
            for (let dy = -0.24; dy <= 0.2401; dy += 0.06) {
              const v = [sx + dx, sy + dy, k, r]
              const sc = score(v).s
              if (sc > bestS) [best, bestS] = [v, sc]
            }
    let steps = [0.04, 0.03, 0.08, 0.06]
    for (let round = 0; round < 6; round++) {
      let improved = true
      while (improved) {
        improved = false
        for (let d = 0; d < 4; d++)
          for (const sgn of [1, -1]) {
            const v = [...best]
            v[d] += sgn * steps[d]
            const sc = score(v).s
            if (sc > bestS) {
              ;[best, bestS] = [v, sc]
              improved = true
            }
          }
      }
      steps = steps.map((x) => x / 2)
    }
    const place = transformAround(base, c, best[0], best[1], Math.exp(clampK(best[2])), best[3])
    return { place, ...score(best) }
  }
  const claim = (p: TemplatePiece, place: M6) => {
    const img = raster(p.outline.map((q) => apply(place, q)))
    for (let i = 0; i < claimed.length; i++) if (img[i * 4 + 3] >= 128) claimed[i] = 1
  }

  for (const p of targets) {
    if (forkGuardsOnly && p.place) {
      if (p.role === 'shroud' && shared === null) shared = scaleOf(p.place)
      claim(p, p.place)
      continue
    }
    const base = pieceToWorld({ ...p, place: undefined }, pieces)
    const r = fit(p, base, { free: shared === null, prior: p.role === 'shroud' ? 0 : 3 })
    p.place = r.place
    if (p.role === 'shroud' && shared === null) shared = scaleOf(r.place)
    claim(p, r.place)
  }

  // Fork guards: plastic low on the fork, below the front fender. Tried with
  // the tall trim pieces that come in pairs; kept only when one fits well.
  if (shared) {
    const fx = WORLD.x1 - (WORLD.x1 - WORLD.x0) * 0.3
    const low = (i: number) => {
      const x = x0 + ((i % MW) / MW) * (x1 - x0)
      const y = y1 - (Math.floor(i / MW) / MH) * (y1 - y0)
      return x > fx && y < 0.75
    }
    const cands = pieces.filter((p) => p.side === 'right' && p.parent === undefined && p.role === 'other' && !p.place && p.bbox.h > p.bbox.w * 1.3)
    let best: { p: TemplatePiece; place: M6; ratio: number } | null = null
    for (const p of cands) {
      // Start at the fork, in the piece's real size.
      const base0 = pieceToWorld({ ...p, place: undefined }, pieces)
      const c = apply(base0, [p.bbox.x + p.bbox.w / 2, p.bbox.y + p.bbox.h / 2])
      // The flat decal wraps round the guard, so it is wider than the guard
      // looks from the side: spilling past it costs little here.
      const r = fit(p, base0, { free: false, area: low, start: [[0.68 - c[0], 0.56 - c[1]]], badWeight: 0.25 })
      // How much of the fork guard plastic it covers.
      const plastic = mask.reduce((n, v, i) => n + (v && !claimed[i] && low(i) ? 1 : 0), 0)
      const ratio = r.good / Math.max(1, plastic)
      if (ratio > 0.6 && (!best || ratio > best.ratio)) best = { p, place: r.place, ratio }
    }
    if (best) {
      best.p.place = best.place
      claim(best.p, best.place)
    }
  }
  return { ...t, pieces }
}
