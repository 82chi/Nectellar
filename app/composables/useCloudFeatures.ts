export function useAccountEnabled() {
  return import.meta.dev || String(useRuntimeConfig().public.accountEnabled) === 'true'
}

export function useCloudWorkspaceEnabled() {
  return useAccountEnabled() && String(useRuntimeConfig().public.syncWorkspace) === 'true'
}
