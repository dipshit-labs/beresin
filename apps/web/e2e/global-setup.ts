import { loadE2EConfig } from './helpers/config'
import { assertFullStackReady, resetDemoWorkspaceIfConfigured } from './helpers/stack'

export default async function globalSetup(): Promise<void> {
  const config = loadE2EConfig()
  await assertFullStackReady(config)
  await resetDemoWorkspaceIfConfigured(config)
}
