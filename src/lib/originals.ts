// The customer's original uploaded files (logos, photos), kept on this device
// in IndexedDB. The designer shows a lighter copy; production gets the
// original with the order (see the production export).

const DB = 'cactus-originals'
const STORE = 'files'

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(STORE)
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
  })
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((res, rej) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE))
    req.onsuccess = () => res(req.result)
    req.onerror = () => rej(req.error)
  })
}

// Keeps a file and returns its key.
export async function keepOriginal(file: File): Promise<string | undefined> {
  const key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  try {
    await run('readwrite', (s) => s.put(file, key))
    return key
  } catch {
    // Private browsing or storage full: the design still works.
    return undefined
  }
}

export async function getOriginal(key: string): Promise<File | undefined> {
  try {
    return await run<File>('readonly', (s) => s.get(key) as IDBRequest<File>)
  } catch {
    return undefined
  }
}
