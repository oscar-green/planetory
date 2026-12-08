import { planetBodyKey, type PlanetBody } from '../generator/body.js'
import { validPlanetPixels, type PlanetPixels } from './data.js'

const DATABASE = 'planetory.canonical-planets-v1'
const STORE = 'surfaces'
const STORAGE_DEADLINE_MS = 250
// Storage is an optional optimization. Bound open/transaction time, including
// blocked upgrades and private-mode/quota failures, independently of generation.
function withStore<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore, result: (value: T) => void) => void,
): Promise<T | undefined> {
  return new Promise(resolve => {
    let db: IDBDatabase | undefined
    let transaction: IDBTransaction | undefined
    let settled = false
    let result: T | undefined
    const finish = (value?: T) => {
      if (settled) return
      settled = true
      clearTimeout(deadline)
      db?.close()
      resolve(value)
    }
    const deadline = setTimeout(() => {
      try {
        transaction?.abort()
      } catch {
        /* Already completed. */
      }
      finish()
    }, STORAGE_DEADLINE_MS)
    try {
      const request = indexedDB.open(DATABASE, 1)
      request.onupgradeneeded = () => {
        if (settled) {
          request.transaction?.abort()
          return
        }
        request.result.createObjectStore(STORE).createIndex('createdAt', 'createdAt')
      }
      request.onerror = () => finish()
      request.onblocked = () => finish()
      request.onsuccess = () => {
        db = request.result
        if (settled) {
          db.close()
          return
        }
        db.onversionchange = () => db?.close()
        try {
          transaction = db.transaction(STORE, mode)
          transaction.oncomplete = () => finish(result)
          transaction.onerror = () => finish()
          transaction.onabort = () => finish()
          action(transaction.objectStore(STORE), value => {
            result = value
          })
        } catch {
          finish()
        }
      }
    } catch {
      finish()
    }
  })
}

/**
 * Read and validate cached canonical planet pixels. Missing or unavailable storage returns
 * undefined.
 */
export async function readSurfaceCache(body: PlanetBody) {
  const value = await withStore<unknown>('readonly', (store, result) => {
    const request = store.get(planetBodyKey(body))
    request.onsuccess = () => result(request.result?.data)
  })
  return validPlanetPixels(value, body) ? value : undefined
}
/**
 * Attempt a bounded cache write of canonical pixels. Cache availability never determines
 * generation correctness.
 */
export async function writeSurfaceCache(data: PlanetPixels) {
  const land = data.land
    ? data.land.rivers.byteLength +
      data.land.water.byteLength +
      data.land.light.byteLength +
      data.land.lights.byteLength +
      data.land.lava.byteLength
    : 0
  // A solid world with its land maps is about 17.5 MiB; three entries are kept.
  if (data.field.byteLength + (data.biomes?.byteLength ?? 0) + (data.biomeWeights?.byteLength ?? 0) + land > 24 * 1024 * 1024) return
  await withStore('readwrite', store => {
    store.put({ data, createdAt: Date.now() }, data.key)
    const count = store.count()
    count.onsuccess = () => {
      let excess = count.result - 3
      if (excess <= 0) return
      const oldest = store.index('createdAt').openKeyCursor()
      oldest.onsuccess = () => {
        const cursor = oldest.result
        if (!cursor || excess <= 0) return
        store.delete(cursor.primaryKey)
        excess--
        cursor.continue()
      }
    }
  })
}
