import { accountApi, SyncRequestError } from '../data/sync'

const authChannel = 'nectellar-account-session'
export const cachedSyncOwnerKey = 'nectellar.sync.owner.v1'

export function cachedSyncOwner(): string | null {
  try {
    const owner = localStorage.getItem(cachedSyncOwnerKey)
    return owner && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(owner) ? owner : null
  } catch {
    return null
  }
}

export function rememberSyncOwner(owner: string | null) {
  try {
    if (owner) localStorage.setItem(cachedSyncOwnerKey, owner)
    else localStorage.removeItem(cachedSyncOwnerKey)
  } catch {
    // If storage is unavailable, the online session can still be restored.
  }
}
let sessionRequest: Promise<string | null> | undefined

export function readAccountOwner() {
  return sessionRequest ??= fetch(accountApi + '/session', {
    cache: 'no-store', signal: AbortSignal.timeout(10_000),
  }).then(async response => {
    if (!response.ok) throw new SyncRequestError(response.status)
    const session: { user?: { id?: string } | null } = await response.json()
    return typeof session?.user?.id === 'string' && session.user.id.trim() ? session.user.id : null
  }).finally(() => { sessionRequest = undefined })
}

export function accountSessionChannel() {
  try {
    return new BroadcastChannel(authChannel)
  } catch {
    return undefined
  }
}

export function useAccountSession() {
  const suspended = useState('account-session-suspended', () => false)

  function suspend() {
    rememberSyncOwner(null)
    suspended.value = true
    const channel = accountSessionChannel()
    channel?.postMessage('logout')
    channel?.close()
  }

  async function signOut() {
    suspend()
    const response = await fetch(accountApi + '/logout', {
      method: 'POST', headers: { Accept: 'application/json' },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20_000),
    })
    if (response.status !== 204) throw new SyncRequestError(response.status)
  }

  return { suspended, suspend, signOut }
}
