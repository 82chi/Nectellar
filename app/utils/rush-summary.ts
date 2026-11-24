import type { RushEntry } from '../data/models'

type PublicSummaryProvider = (entry: Readonly<RushEntry>, signal: AbortSignal) => Promise<string | undefined>

// Supply a provider only for an app with a documented, public, anonymous endpoint.
export const rushSummaryProviders: ReadonlyMap<string, PublicSummaryProvider> = new Map()
