// `adapter install|remove <name>`: an adapter put into its agent's own
// config or taken out; for one the agent installs itself, what to do instead.

import { WorkspaceError } from '../kit.ts'
import { needs } from './command.ts'
import type { Handler } from './command.ts'

export const adapter: Handler = (a, { adapters }) => {
  const list = needs(adapters, 'adapter')
  const [verb, name] = a.rest
  const found = list.find(x => x.name === name)
  if (found?.installHint !== undefined) return found.installHint
  if (found?.install === undefined || found.remove === undefined) {
    const names = list.filter(x => x.install !== undefined).map(x => x.name)
    throw new WorkspaceError(`adapter takes install or remove and an adapter: ${names.join(', ')} (not "${name ?? ''}")`)
  }
  if (verb === 'install') return found.install(process.env)
  if (verb === 'remove') return found.remove(process.env)
  throw new WorkspaceError(`adapter takes install or remove, not "${verb ?? ''}"`)
}
