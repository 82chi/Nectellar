import type { OrbitEvent, RushEntry, ShredderHistoryEvent, ShredderTask } from './models'

export const databaseName = 'nectellar'
export const databaseVersion = 1

export interface StoreRecords {
  orbitEvents: OrbitEvent
  shredderTasks: ShredderTask
  shredderHistory: ShredderHistoryEvent
  rushEntries: RushEntry
}

type StoreName = keyof StoreRecords
type Change = {
  [Name in StoreName]:
    | { store: Name; kind: 'put'; record: StoreRecords[Name] }
    | { store: Name; kind: 'delete'; id: string }
}[StoreName]

const storeNames = ['orbitEvents', 'shredderTasks', 'shredderHistory', 'rushEntries'] as const satisfies readonly StoreName[]

function transactionComplete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'))
  })
}

export function createNectellarDatabase(factory: IDBFactory, name = databaseName,
  initial?: Partial<{ [K in StoreName]: StoreRecords[K][] }>) {
  let connection: Promise<IDBDatabase> | undefined

  function open() {
    connection ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(name, databaseVersion)
      let blocked = false
      request.onupgradeneeded = () => {
        for (const name of storeNames) {
          if (!request.result.objectStoreNames.contains(name)) {
            const store = request.result.createObjectStore(name, { keyPath: 'id' })
            for (const record of initial?.[name] ?? []) store.add(record)
          }
        }
      }
      request.onerror = () => reject(request.error)
      request.onblocked = () => {
        blocked = true
        reject(new Error('IndexedDB is blocked by another open tab'))
      }
      request.onsuccess = () => {
        const database = request.result
        if (blocked) {
          database.close()
          return
        }
        database.onversionchange = () => {
          database.close()
          connection = undefined
        }
        resolve(database)
      }
    }).catch((error: unknown) => {
      connection = undefined
      throw error
    })

    return connection
  }

  async function readAll<Name extends StoreName>(name: Name): Promise<StoreRecords[Name][]> {
    const database = await open()
    const transaction = database.transaction(name, 'readonly')
    const request = transaction.objectStore(name).getAll()
    await transactionComplete(transaction)
    return request.result as StoreRecords[Name][]
  }

  async function write(changes: readonly Change[]): Promise<void> {
    if (changes.length === 0) return
    const database = await open()
    const transaction = database.transaction([...new Set(changes.map(change => change.store))], 'readwrite')
    const complete = transactionComplete(transaction)

    try {
      for (const change of changes) {
        const store = transaction.objectStore(change.store)
        if (change.kind === 'put') store.put(change.record)
        else store.delete(change.id)
      }
    } catch (error) {
      transaction.abort()
      await complete.catch(() => undefined)
      throw error
    }

    await complete
  }

  async function mutateRecord<Name extends StoreName>(
    name: Name,
    id: string,
    mutate: (current: StoreRecords[Name] | undefined) => readonly (
      | { kind: 'add' | 'put'; record: StoreRecords[Name] }
      | { kind: 'delete'; id: string }
    )[],
  ) {
    const database = await open()
    const transaction = database.transaction(name, 'readwrite')
    const complete = transactionComplete(transaction)
    const store = transaction.objectStore(name)
    const request = store.get(id)
    let failure: unknown

    request.onsuccess = () => {
      try {
        for (const change of mutate(request.result as StoreRecords[Name] | undefined)) {
          if (change.kind === 'delete') store.delete(change.id)
          else if (change.kind === 'add') store.add(change.record)
          else store.put(change.record)
        }
      } catch (error) {
        failure = error
        transaction.abort()
      }
    }

    try {
      await complete
    } catch (error) {
      throw failure ?? error
    }
  }

  async function readTaskSnapshot(): Promise<{
    tasks: ShredderTask[]
    history: ShredderHistoryEvent[]
    pendingTaskIds?: string[]
  }> {
    const database = await open()
    const transaction = database.transaction(['shredderTasks', 'shredderHistory'], 'readonly')
    const complete = transactionComplete(transaction)
    const tasks = transaction.objectStore('shredderTasks').getAll()
    const history = transaction.objectStore('shredderHistory').getAll()
    await complete
    return { tasks: tasks.result as ShredderTask[], history: history.result as ShredderHistoryEvent[] }
  }

  async function mutateTask(
    id: string,
    mutate: (task: ShredderTask | undefined, completion: ShredderHistoryEvent | undefined) => {
      task: ShredderTask
      addHistory?: ShredderHistoryEvent
      deleteHistory?: string
    },
  ) {
    const database = await open()
    const transaction = database.transaction(['shredderTasks', 'shredderHistory'], 'readwrite')
    const complete = transactionComplete(transaction)
    const tasks = transaction.objectStore('shredderTasks')
    const history = transaction.objectStore('shredderHistory')
    let failure: unknown

    function apply(current: ShredderTask | undefined, completion?: ShredderHistoryEvent) {
      try {
        const changes = mutate(current, completion)
        tasks.put(changes.task)
        if (changes.addHistory) history.add(changes.addHistory)
        if (changes.deleteHistory) history.delete(changes.deleteHistory)
      } catch (error) {
        failure = error
        transaction.abort()
      }
    }

    const request = tasks.get(id)
    request.onsuccess = () => {
      const task = request.result as ShredderTask | undefined
      if (!task?.currentCompletionId) {
        apply(task)
        return
      }
      const completion = history.get(task.currentCompletionId)
      completion.onsuccess = () => apply(task, completion.result as ShredderHistoryEvent | undefined)
    }

    try {
      await complete
    } catch (error) {
      throw failure ?? error
    }
  }

  async function reorderTasks(order: (tasks: ShredderTask[]) => string[]) {
    const database = await open()
    const transaction = database.transaction('shredderTasks', 'readwrite')
    const complete = transactionComplete(transaction)
    const store = transaction.objectStore('shredderTasks')
    const read = store.getAll()
    let failure: unknown
    read.onsuccess = () => {
      try {
        const tasks = read.result as ShredderTask[]
        const positions = new Map(order(tasks).map((id, index) => [id, index]))
        for (const task of tasks) {
          const position = positions.get(task.id)
          if (position !== undefined && task.position !== position) store.put({ ...task, position })
        }
      } catch (error) {
        failure = error
        transaction.abort()
      }
    }
    try { await complete } catch (error) { throw failure ?? error }
  }

  async function mutateRushEntries(
    mutate: (entries: RushEntry[]) => { puts: readonly RushEntry[]; deletedId?: string },
  ) {
    const database = await open()
    const transaction = database.transaction('rushEntries', 'readwrite')
    const complete = transactionComplete(transaction)
    const store = transaction.objectStore('rushEntries')
    const read = store.getAll()
    let failure: unknown
    read.onsuccess = () => {
      try {
        const { puts, deletedId } = mutate(read.result as RushEntry[])
        if (deletedId !== undefined) store.delete(deletedId)
        for (const entry of puts) store.put(entry)
      } catch (error) {
        failure = error
        transaction.abort()
      }
    }

    try {
      await complete
    } catch (error) {
      throw failure ?? error
    }
  }

  return { readAll, write, mutateRecord, readTaskSnapshot, mutateTask, reorderTasks, mutateRushEntries }
}

let browserDatabase: ReturnType<typeof createNectellarDatabase> | undefined

export function getNectellarDatabase() {
  return browserDatabase ??= createNectellarDatabase(window.indexedDB)
}
