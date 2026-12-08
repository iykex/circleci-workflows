// `orca plugin check` renders the panel once per scenario with the worker on a fresh host.
// `fixture: true` makes the worker serve sample data instead of calling CircleCI.
import { defineCheck } from 'orca/testing'

export default defineCheck({
  sample: { storage: { fixture: true } },
  noToken: { settings: { project: 'gh/acme/app' } }
})
