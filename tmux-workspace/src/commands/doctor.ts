// `doctor`: what works and what does not, and what to do about it; exits 1
// when something is ✗. `version`: this copy's version and folder.

import { diagnose, gatherFacts, renderDoctor } from '../doctor.ts'
import { ROOT, version as versionOf } from '../kit.ts'
import { needs } from './command.ts'
import type { Handler } from './command.ts'

export const doctor: Handler = (_, { t, adapters }) => {
  const list = needs(adapters, 'doctor')
  const { text, failed } = renderDoctor(diagnose(gatherFacts(process.env, t, list), list))
  return { text, code: failed ? 1 : 0 }
}

export const version: Handler = () => `tmux-workspace ${versionOf()} (${ROOT})`
