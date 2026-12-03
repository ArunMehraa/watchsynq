import { makeDeviceIdentity, type DeviceIdentity } from './deviceKeyCrypto'

type RoomDeviceRecord = { identity: DeviceIdentity }
let database: Promise<IDBDatabase> | undefined

function openStore() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('synq-room-devices', 1)
    request.onupgradeneeded = () => { request.result.createObjectStore('rooms') }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => { db.close(); database = undefined }
      resolve(db)
    }
    request.onerror = () => reject(request.error)
  }).catch(error => { database = undefined; throw error })
  return database
}

async function deviceRecord(scope: string, update?: (current: RoomDeviceRecord | undefined) => RoomDeviceRecord | undefined) {
  const db = await openStore()
  return new Promise<RoomDeviceRecord | undefined>((resolve, reject) => {
    const transaction = db.transaction('rooms', update ? 'readwrite' : 'readonly')
    const store = transaction.objectStore('rooms')
    const request = store.get(scope)
    let result: RoomDeviceRecord | undefined
    request.onsuccess = () => {
      try {
        result = request.result as RoomDeviceRecord | undefined
        const next = update?.(result)
        if (next && next !== result) { store.put(next, scope); result = next }
      } catch (error) {
        transaction.abort()
        reject(error)
      }
    }
    transaction.oncomplete = () => resolve(result)
    transaction.onabort = () => reject(transaction.error ?? new Error('Could not save this device.'))
  })
}

export async function getRoomDevice(scope: string, signal: AbortSignal) {
  const saved = await deviceRecord(scope)
  if (signal.aborted) return
  if (saved) return saved.identity
  const identity = await makeDeviceIdentity()
  if (signal.aborted) return
  const record = await deviceRecord(scope, current => signal.aborted ? current : current ?? { identity })
  return record?.identity
}

export async function clearRoomDevice(scope: string) {
  const db = await openStore()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('rooms', 'readwrite')
    transaction.objectStore('rooms').delete(scope)
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
  })
}
