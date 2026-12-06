import { SyncRequestError } from '../data/sync'

const authChannel = 'nectellar-development-auth'
let sessionRequest: Promise<string | null> | undefined

export function readDevelopmentOwner() {
  return sessionRequest ??= fetch('/api/dev/auth/session', {
    cache: 'no-store', signal: AbortSignal.timeout(10_000),
  }).then(async response => {
    if (!response.ok) throw new SyncRequestError(response.status)
    const session: { user?: { id?: string } | null } = await response.json()
    return typeof session?.user?.id === 'string' && session.user.id.trim() ? session.user.id : null
  }).finally(() => { sessionRequest = undefined })
}

export function developmentAccountChannel() {
  try {
    return new BroadcastChannel(authChannel)
  } catch {
    return undefined
  }
}

export function useDevelopmentAccount() {
  const suspended = useState('development-account-suspended', () => false)

  function suspend() {
    suspended.value = true
    const channel = developmentAccountChannel()
    channel?.postMessage('logout')
    channel?.close()
  }

  async function signOut() {
    suspend()
    const response = await fetch('/api/dev/auth/logout', {
      method: 'POST', headers: { Accept: 'application/json' },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20_000),
    })
    if (response.status !== 204) throw new SyncRequestError(response.status)
  }

  return { suspended, suspend, signOut }
}
