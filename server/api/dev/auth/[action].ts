import { accountHandler } from '../../../utils/account-route'
import { developmentGoogleConfig } from '../../../utils/google-development'

export default accountHandler(event => {
  const config = developmentGoogleConfig(event)
  if (!config) return null
  const { syncDevelopmentEnabled, syncHostedDevelopmentEnabled } = useRuntimeConfig(event)
  const enabled = String(syncDevelopmentEnabled) === 'true' && (!config.hosted || (
    String(syncHostedDevelopmentEnabled) === 'true' && config.origin.startsWith('https://')
  ))
  return { ...config, syncProfile: enabled ? (config.hosted ? 'nectellar_sync_api' : 'nectellar_api') : null }
})
