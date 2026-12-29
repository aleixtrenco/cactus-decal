import { create } from 'zustand'
import { bikeById, makeInfo } from '../data/bikes'
import { designById, NEON_HEXES, type DesignId, type LogoSlot, type Palette } from '../data/designs'
import type { FontId, FontId as NumberFont } from '../data/fonts'
import { paintColors, type Paint } from '../lib/paint'
import type { ExtraId, FinishId, KitId, MaterialId, PriceInput } from '../data/pricing'
import { defaultZones, kitDesignById, type KitDesignChoice } from '../lib/kitDesigns'

export type PlasticsId = 'oem' | 'white' | 'black'

export interface Logo {
  id: string
  name: string
  src: string
  slot: LogoSlot
}

export type ShapeId =
  | 'stripe'
  | 'twin'
  | 'chevron'
  | 'slash'
  | 'star'
  | 'circle'
  | 'triangle'
  | 'flame'
  | 'bolt'
  | 'checker'
  | 'cactus'
  | 'swoosh'
  | 'claw'
  | 'speed'
  | 'arrow'
  | 'diamond'
  | 'hexagon'
  | 'wave'
  | 'dots'
  | 'splat'
  | 'shield'
// A main panel (both sides mirror), the whole kit, or one template piece
// ("p" + its id) such as a fork guard or the front plate.
export type LayerPanel = 'shroud' | 'sidePlate' | 'rearFender' | 'frontFender' | 'kit' | `p${number}`

export const pieceIdOf = (panel: LayerPanel): number | null => (/^p\d+$/.test(panel) ? +panel.slice(1) : null)

// Something the customer added on top of the design: a shape, a line of
// text or an image. Position (x, y) is 0–1 across the panel; size is the
// height as a share of the panel's height; rotation in degrees.
export interface Layer {
  id: string
  kind: 'shape' | 'text' | 'image'
  panel: LayerPanel
  x: number
  y: number
  size: number
  rotation: number
  opacity: number
  fill: Paint
  outline?: string
  shape?: ShapeId
  text?: string
  font?: FontId
  src?: string
  name?: string
  // Image only: stretch over the whole kit as the background.
  cover?: boolean
  // Image only: an uploaded logo (listed in the Logos step).
  logo?: boolean
  // Image only: one piece of a design the customer uploaded, fitted into the
  // template piece of `panel` ("p<id>") by lib/importDesign.ts.
  fit?: boolean
  // Mirrored left to right.
  flip?: boolean
  // Image only: the uploaded file's own size in pixels (the copy shown is
  // smaller), for the print-resolution check; the original is kept on this
  // device under `original` (see lib/originals.ts) for production.
  px?: [number, number]
  original?: string
  // Image only: picked from the logo library (its id).
  libraryId?: string
}

export type RiderText = 'number' | 'name' | 'make'
export type RiderPlace = RiderText | `${RiderText}:left`
export interface TextPlace {
  x: number
  y: number
  size: number
  rotation: number
}

export interface KitConfig {
  bikeId: string
  designId: DesignId
  colors: Palette
  plastics: PlasticsId
  // plateColor: the side plates; frontPlateColor: the front plate (follows
  // the side plates until it is set on its own).
  // `place`: where the customer moved or resized the number, name or make
  // lettering (like a layer on that panel), per side: "number" is the right
  // side, "number:left" the left. Automatic until then.
  rider: {
    name: string
    number: string
    font: NumberFont
    numberColor: string
    plateColor: string
    frontPlateColor?: string
    nameColor: string
    // The number's own font (the name's font otherwise).
    numberFont?: NumberFont
    // Outline colours: unset picks one automatically, "none" has none.
    numberOutline?: string
    nameOutline?: string
    place?: Partial<Record<RiderPlace, TextPlace>>
  }
  makeLettering: boolean
  logos: Logo[]
  layers: Layer[]
  // Base colour per part (main panels or single pieces "p<id>"); the plates
  // use the rider's plate colours, the whole kit colors.base.
  partColors: Partial<Record<LayerPanel, Paint>>
  // Ready-made areas switched on, with their colour: "<panel>|<area>" (see
  // lib/zones.ts). Optional so older saved kits still load.
  zones?: Partial<Record<string, Paint>>
  // The base design (see lib/kitDesigns.ts) and the customer's zone colours.
  // None: a blank kit.
  kitDesign?: KitDesignChoice
  // Preview-only colours of the bike itself (frame, rims, ...), by part.
  bikeColors?: Partial<Record<string, string>>
  // How the customer moved, turned or resized those areas.
  zoneAdjust?: Partial<Record<string, { x: number; y: number; r: number; s: number }>>
  kit: KitId
  finish: FinishId
  material: MaterialId
  extras: ExtraId[]
  notes: string
}

// Every kit starts blank: one base colour, no lettering, number or layers,
// so the customer builds the whole design on the template.
export const defaultConfig = (): KitConfig => {
  const d = designById('blank')
  return {
    // Start on a bike with a real 3D model.
    bikeId: 'husq-tcfc-16',
    designId: d.id,
    colors: { ...d.palette },
    plastics: 'black',
    rider: { name: '', number: '', font: 'italic', numberColor: '#101010', plateColor: d.palette.base, nameColor: '#101010' },
    makeLettering: false,
    logos: [],
    layers: [],
    partColors: {},
    zones: {},
    kit: 'full',
    finish: 'gloss',
    material: 'standard',
    extras: [],
    notes: '',
  }
}

export const plasticsHex = (c: KitConfig) =>
  c.plastics === 'white' ? '#f4f4f2' : c.plastics === 'black' ? '#141414' : makeInfo(bikeById(c.bikeId).make).oem

export const usesNeon = (c: KitConfig) =>
  [...Object.values(c.colors), ...Object.values(c.partColors ?? {}), ...Object.values(c.zones ?? {}), ...Object.values(c.kitDesign?.zones ?? {}), ...Object.values(c.kitDesign?.parts ?? {}), c.rider.numberColor, c.rider.plateColor, c.rider.frontPlateColor ?? '', c.rider.nameColor, ...c.layers.map((l) => l.fill)].flatMap(paintColors).some((h) => NEON_HEXES.has(h))

export const priceInput = (c: KitConfig): PriceInput => ({
  kit: c.kit,
  bikeType: bikeById(c.bikeId).type,
  finish: c.finish,
  material: c.material,
  extras: c.extras,
  usesNeon: usesNeon(c),
})

export const platesOnly = (c: { kit?: KitId }) => c.kit === 'plates'

export const STEPS = ['Bike', 'Design', 'Kit & finish', 'Review'] as const
// The step where the template is designed.
export const DESIGN_STEP = 1
export type Step = (typeof STEPS)[number]

interface Store {
  config: KitConfig
  step: number
  // The layer being edited (shared by the Graphics panel and the designer).
  selected: string | null
  select: (id: string | null) => void
  // The panel being designed: new layers go here and it is highlighted.
  panel: LayerPanel
  setPanel: (p: LayerPanel) => void
  duplicateLayer: (id: string) => void
  set: (patch: Partial<KitConfig>) => void
  setRider: (patch: Partial<KitConfig['rider']>) => void
  setColor: (slot: keyof Palette, hex: string) => void
  chooseDesign: (id: DesignId) => void
  // A base design from the catalogue, or none for a blank kit.
  chooseKitDesign: (id: string | null) => void
  // One zone's colour: for the whole kit, or for one part only.
  setZone: (zone: string, paint: Paint, panel?: string) => void
  // Back to the kit colour for this part (one zone, or all of them).
  clearPartZones: (panel: string, zone?: string) => void
  setBikeColor: (part: string, hex: string | null) => void
  // Undo history of the design (not of the step or selection).
  past: KitConfig[]
  future: KitConfig[]
  undo: () => void
  redo: () => void
  // Start again with an empty kit on the same bike.
  reset: () => void
  toggleExtra: (id: ExtraId) => void
  addLogo: (logo: Logo) => void
  updateLogo: (id: string, patch: Partial<Logo>) => void
  removeLogo: (id: string) => void
  addLayer: (layer: Layer) => void
  updateLayer: (id: string, patch: Partial<Layer>) => void
  removeLayer: (id: string) => void
  moveLayer: (id: string, by: number) => void
  layerTo: (id: string, end: 'front' | 'back') => void
  setStep: (n: number) => void
  load: (c: KitConfig) => void
}

export const useConfig = create<Store>((set) => ({
  config: defaultConfig(),
  step: 0,
  selected: null,
  // Selecting a layer also switches to the panel it is on.
  select: (id) => set((s) => ({ selected: id, panel: s.config.layers.find((l) => l.id === id)?.panel ?? s.panel })),
  panel: 'shroud',
  setPanel: (panel) => set((s) => ({ panel, selected: s.config.layers.find((l) => l.id === s.selected)?.panel === panel ? s.selected : null })),
  duplicateLayer: (id) =>
    set((s) => {
      const l = s.config.layers.find((x) => x.id === id)
      if (!l) return s
      const copy = { ...l, id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()), x: l.x + 0.06, y: l.y - 0.06 }
      return { config: { ...s.config, layers: [...s.config.layers, copy] }, selected: copy.id }
    }),
  set: (patch) => set((s) => ({ config: { ...s.config, ...patch } })),
  setRider: (patch) => set((s) => ({ config: { ...s.config, rider: { ...s.config.rider, ...patch } } })),
  setColor: (slot, hex) => set((s) => ({ config: { ...s.config, colors: { ...s.config.colors, [slot]: hex } } })),
  chooseDesign: (id) =>
    set((s) => {
      const d = designById(id)
      const c = s.config
      // A blank start is truly empty: no lettering, number, logos or layers,
      // and plates in the base colour, so the customer builds everything.
      if (id === 'blank')
        return {
          selected: null,
          config: {
            ...c,
            designId: id,
            colors: { ...d.palette },
            makeLettering: false,
            logos: [],
            layers: [],
            partColors: {},
            rider: { ...c.rider, name: '', number: '', plateColor: d.palette.base, frontPlateColor: undefined, numberColor: '#101010', nameColor: '#101010' },
          },
        }
      // Leaving a blank start brings the usual lettering back.
      const fromBlank = c.designId === 'blank'
      const base = defaultConfig().rider
      return {
        config: {
          ...c,
          designId: id,
          colors: { ...d.palette },
          partColors: {},
          makeLettering: fromBlank ? true : c.makeLettering,
          // Each design brings plates and lettering that suit it.
          rider: { ...c.rider, frontPlateColor: undefined, ...(fromBlank ? { name: c.rider.name || base.name, number: c.rider.number || base.number } : {}), ...d.rider },
        },
      }
    }),
  chooseKitDesign: (id) =>
    set((s) => {
      const c = s.config
      const d = id ? kitDesignById(id) : undefined
      if (!d) return { config: { ...c, kitDesign: undefined } }
      const zones = defaultZones(d)
      return {
        config: {
          ...c,
          kitDesign: { id: d.id, zones },
          // Pieces the design does not cover, and the plates, take its colours.
          colors: { ...c.colors, base: zones.base ?? c.colors.base },
          partColors: {},
          rider: { ...c.rider, ...d.rider },
        },
      }
    }),
  setZone: (zone, paint, panel) =>
    set((s) => {
      const k = s.config.kitDesign
      if (!k) return s
      if (!panel || panel === 'kit') {
        // A kit-wide colour also replaces that zone's colour on every part.
        const parts = Object.fromEntries(Object.entries(k.parts ?? {}).filter(([key]) => !key.endsWith(`|${zone}`)))
        const colors = zone === 'base' ? { ...s.config.colors, base: paint } : s.config.colors
        return { config: { ...s.config, colors, kitDesign: { ...k, zones: { ...k.zones, [zone]: paint }, parts } } }
      }
      return { config: { ...s.config, kitDesign: { ...k, parts: { ...k.parts, [`${panel}|${zone}`]: paint } } } }
    }),
  clearPartZones: (panel, zone) =>
    set((s) => {
      const k = s.config.kitDesign
      if (!k?.parts) return s
      const parts = Object.fromEntries(Object.entries(k.parts).filter(([key]) => (zone ? key !== `${panel}|${zone}` : !key.startsWith(`${panel}|`))))
      return { config: { ...s.config, kitDesign: { ...k, parts } } }
    }),
  setBikeColor: (part, hex) =>
    set((s) => {
      const b = { ...s.config.bikeColors }
      if (hex) b[part] = hex
      else delete b[part]
      return { config: { ...s.config, bikeColors: b } }
    }),
  past: [],
  future: [],
  undo: () =>
    set((s) => {
      const prev = s.past[s.past.length - 1]
      if (!prev) return s
      restoring = true
      return { config: prev, past: s.past.slice(0, -1), future: [s.config, ...s.future].slice(0, HISTORY) }
    }),
  redo: () =>
    set((s) => {
      const next = s.future[0]
      if (!next) return s
      restoring = true
      return { config: next, future: s.future.slice(1), past: [...s.past, s.config].slice(-HISTORY) }
    }),
  reset: () => set((s) => ({ config: { ...defaultConfig(), bikeId: s.config.bikeId, plastics: s.config.plastics, kit: s.config.kit }, selected: null })),
  toggleExtra: (id) =>
    set((s) => {
      const has = s.config.extras.includes(id)
      return { config: { ...s.config, extras: has ? s.config.extras.filter((e) => e !== id) : [...s.config.extras, id] } }
    }),
  addLogo: (logo) => set((s) => ({ config: { ...s.config, logos: [...s.config.logos, logo] } })),
  updateLogo: (id, patch) =>
    set((s) => ({ config: { ...s.config, logos: s.config.logos.map((l) => (l.id === id ? { ...l, ...patch } : l)) } })),
  removeLogo: (id) => set((s) => ({ config: { ...s.config, logos: s.config.logos.filter((l) => l.id !== id) } })),
  addLayer: (layer) => set((s) => ({ config: { ...s.config, layers: [...s.config.layers, layer] } })),
  updateLayer: (id, patch) =>
    set((s) => ({ config: { ...s.config, layers: s.config.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) } })),
  removeLayer: (id) => set((s) => ({ config: { ...s.config, layers: s.config.layers.filter((l) => l.id !== id) } })),
  // Forward (+1) or backward (-1) past the next item on the same panel:
  // later in the list is drawn on top.
  moveLayer: (id, by) =>
    set((s) => {
      const ls = [...s.config.layers]
      const i = ls.findIndex((l) => l.id === id)
      if (i < 0) return s
      let j = i + by
      while (j >= 0 && j < ls.length && ls[j].panel !== ls[i].panel) j += by
      if (j < 0 || j >= ls.length) return s
      const [l] = ls.splice(i, 1)
      ls.splice(j, 0, l)
      return { config: { ...s.config, layers: ls } }
    }),
  layerTo: (id, end) =>
    set((s) => {
      const l = s.config.layers.find((x) => x.id === id)
      if (!l) return s
      const rest = s.config.layers.filter((x) => x.id !== id)
      return { config: { ...s.config, layers: end === 'front' ? [...rest, l] : [l, ...rest] } }
    }),
  setStep: (n) => set({ step: n }),
  load: (c) => set({ config: c }),
}))

// ---------- Undo history and autosave ----------

const HISTORY = 60
// Set by undo/redo so their own change is not recorded as a new step.
let restoring = false
let lastPush = 0
useConfig.subscribe((s, prev) => {
  if (s.config === prev.config) return
  if (restoring) {
    restoring = false
    return
  }
  // Quick runs of changes (dragging a slider, a colour or a layer) undo as one.
  const now = Date.now()
  if (now - lastPush < 600 && s.past.length) {
    lastPush = now
    if (s.future.length) useConfig.setState({ future: [] })
    return
  }
  lastPush = now
  useConfig.setState({ past: [...s.past, prev.config].slice(-HISTORY), future: [] })
})

export const AUTOSAVE_KEY = 'cactus-kit-v1'
let saveTimer: ReturnType<typeof setTimeout> | undefined
if (typeof window !== 'undefined')
  useConfig.subscribe((s, prev) => {
    if (s.config === prev.config) return
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      const save = (c: KitConfig) => localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ at: Date.now(), config: c }))
      try {
        save(s.config)
      } catch {
        // Too big for the browser's storage (large photos): keep the rest.
        try {
          save({ ...s.config, logos: [], layers: s.config.layers.filter((l) => !l.src?.startsWith('data:')) })
        } catch {
          /* storage unavailable */
        }
      }
    }, 500)
  })

// The kit saved on this device, if any.
export function savedKit(): { at: number; config: KitConfig } | null {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY)
    if (!raw) return null
    const v = JSON.parse(raw)
    if (!v?.config?.bikeId) return null
    const base = defaultConfig()
    return { at: v.at, config: { ...base, ...v.config, colors: { ...base.colors, ...v.config.colors }, rider: { ...base.rider, ...v.config.rider } } }
  } catch {
    return null
  }
}

// Development only: lets browser tests drive the store.
if (import.meta.env.DEV && typeof window !== 'undefined') Object.assign(window, { __cdlConfig: useConfig })
