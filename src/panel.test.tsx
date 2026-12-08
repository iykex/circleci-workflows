import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import { fixtureDetail, fixtureInsights, fixtureRuns } from './fixtures'

const ctx = (hasToken: boolean) => ({ slug: 'gh/acme/app', branch: 'main', source: 'workspace' as const, hasToken })

const host = (hasToken = true) => {
  let token = hasToken
  return mockHost({
    requests: {
      'ci.context': () => ctx(token),
      'ci.setToken': ({ token: t }) => (t === 'good' ? ((token = true), { ok: true as const, data: { user: 'me' } }) : { ok: false as const, error: 'CircleCI rejected the token (401).' }),
      'ci.runs': () => ({ ok: true as const, data: fixtureRuns }),
      'ci.insights': () => ({ ok: true as const, data: fixtureInsights }),
      'ci.workflow': ({ workflowId }) => ({ ok: true as const, data: fixtureDetail(workflowId) }),
      'ci.action': () => ({ ok: true as const, data: null })
    }
  })
}

test('asks for a token, rejects a bad one, accepts a good one', async () => {
  const view = await mount(panel, { host: host(false) })
  assert.ok(view.summary().join('\n').includes('Connect CircleCI') || view.find({ type: 'Card' }))
  await view.type({ label: 'Personal API token' }, 'bad')
  await view.press({ text: 'Save token' })
  assert.ok(view.find({ text: 'CircleCI rejected the token (401).' }))
  await view.type({ label: 'Personal API token' }, 'good', { replace: true })
  await view.press({ text: 'Save token' })
  assert.equal(view.rowsOf({ label: 'Workflows' }).length, fixtureRuns.length)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('opens a held deploy and approves it', async () => {
  const view = await mount(panel, { host: host() })
  await view.activateRow({ label: 'Workflows' }, 'wf-1')
  assert.ok(view.find({ text: 'Approve' }))
  await view.press({ text: 'Approve' })
  assert.ok(view.find({ text: 'Approved.' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('shows insights', async () => {
  const view = await mount(panel, { host: host() })
  await view.select({ label: 'View' }, 'health')
  assert.equal(view.findAll({ type: 'Card' }).length, fixtureInsights.length)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
