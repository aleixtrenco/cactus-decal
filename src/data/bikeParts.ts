// Parts of the bike itself that customers can recolour in the preview only
// (they are not printed). Which materials of each 3D model belong to a part
// is listed per model file in public/models/parts.json, e.g.
//   { "honda-crf.glb": { "rims": ["RIMS"], "frame": ["METAL"] } }
// so a new model only needs an entry there.

import { create } from 'zustand'

export const BIKE_PARTS = [
  { id: 'frame', label: 'Frame' },
  { id: 'swingarm', label: 'Swingarm' },
  { id: 'rims', label: 'Rims' },
  { id: 'hubs', label: 'Hubs' },
  { id: 'clamps', label: 'Triple clamps' },
  { id: 'forkUpper', label: 'Upper fork' },
  { id: 'forkLower', label: 'Lower fork' },
  { id: 'seat', label: 'Seat' },
] as const

export const BIKE_PART_COLOURS = [
  { name: 'Stock', hex: '' },
  { name: 'Black', hex: '#141414' },
  { name: 'Silver', hex: '#b9bdc2' },
  { name: 'Gold', hex: '#c9a23a' },
  { name: 'Blue', hex: '#1d4fd1' },
  { name: 'Red', hex: '#c8102e' },
  { name: 'Orange', hex: '#ff6a13' },
  { name: 'Green', hex: '#4f9e2a' },
  { name: 'White', hex: '#eeeeee' },
]

type PartMap = Record<string, Record<string, string[]>>
export const useModelParts = create<{ map: PartMap }>(() => ({ map: {} }))
let loading: Promise<void> | null = null
export function loadModelParts() {
  loading ??= fetch(`${import.meta.env.BASE_URL}models/parts.json`)
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}))
    .then((map: PartMap) => useModelParts.setState({ map }))
  return loading
}

const fileOf = (url: string) => url.split('/').pop()!.replace(/-m\.glb$/, '.glb')
// The parts a model can recolour, with their material names.
export const partsOfModel = (map: PartMap, url: string | undefined) => (url ? (map[fileOf(url)] ?? {}) : {})
