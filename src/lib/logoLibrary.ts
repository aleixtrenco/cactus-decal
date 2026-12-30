// The logo library customers pick from: public/logos/index.json, plus logos
// uploaded in Admin (api/library.ts), merged by category.

import { create } from 'zustand'

export interface LibraryLogo {
  id: string
  name: string
  src: string
  // Uploaded in Admin (can be removed there).
  uploaded?: boolean
}
export interface LogoCategory {
  id: string
  label: string
  logos: LibraryLogo[]
}

export const useLogoLibrary = create<{ cats: LogoCategory[]; loaded: boolean }>(() => ({ cats: [], loaded: false }))

const json = (url: string) =>
  fetch(url)
    .then((r) => (r.ok && r.headers.get('content-type')?.includes('json') ? r.json() : null))
    .catch(() => null)

// Adds logos to categories (new categories at the end).
function merge(into: LogoCategory[], extra: LogoCategory[]) {
  const out = into.map((c) => ({ ...c, logos: [...c.logos] }))
  for (const c of extra) {
    const at = out.find((x) => x.id === c.id)
    if (at) at.logos.push(...c.logos.filter((l) => !at.logos.some((x) => x.id === l.id)))
    else out.push({ ...c, logos: [...c.logos] })
  }
  return out
}

let loading: Promise<void> | null = null
export const loadLogoLibrary = () =>
  (loading ??= Promise.all([json(`${import.meta.env.BASE_URL}logos/index.json`), json('/api/library?kind=logos')]).then(([built, uploaded]) => {
    const base: LogoCategory[] = Array.isArray(built) ? built : []
    const up: LogoCategory[] = (Array.isArray(uploaded?.categories) ? uploaded.categories : []).map((c: LogoCategory) => ({ ...c, logos: c.logos.map((l) => ({ ...l, uploaded: true })) }))
    useLogoLibrary.setState((s) => ({ cats: merge(merge(base, up), s.cats), loaded: true }))
  }))

// Adds a logo in this tab (after uploading it, or in the Admin preview).
export function putLocalLogo(category: { id: string; label: string }, logo: LibraryLogo) {
  useLogoLibrary.setState((s) => ({ cats: merge(s.cats, [{ ...category, logos: [logo] }]) }))
}
export function dropLogo(id: string) {
  useLogoLibrary.setState((s) => ({ cats: s.cats.map((c) => ({ ...c, logos: c.logos.filter((l) => l.id !== id) })) }))
}
