import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import { setHttp } from './circleci'

const pipeline = { id: 'p1', number: 42, state: 'created', created_at: '2026-12-08T10:00:00Z', trigger: { type: 'webhook', actor: { login: 'me' } }, vcs: { branch: 'main', revision: 'abcdef1', commit: { subject: 'Fix it' } } }

test('saves a token only after CircleCI accepts it, then lists workflows', async () => {
  const seen: string[] = []
  setHttp(async (method, url, token) => {
    seen.push(`${method} ${url.replace('https://circleci.com/api/v2/', '')}`)
    if (token !== 'good') return { status: 401, json: { message: 'Invalid token provided.' } }
    if (url.endsWith('/me')) return { status: 200, json: { login: 'me', name: 'Me' } }
    if (url.includes('/project/gh/acme/app/pipeline')) return { status: 200, json: { items: [pipeline] } }
    if (url.endsWith('/pipeline/p1/workflow'))
      return { status: 200, json: { items: [{ id: 'w1', name: 'build', status: 'failed', created_at: '2026-12-08T10:00:00Z', stopped_at: '2026-12-08T10:05:00Z', pipeline_id: 'p1', pipeline_number: 42 }] } }
    return { status: 404, json: { message: 'nope' } }
  })
  const host = mockHost({ settings: { project: 'gh/acme/app' } })
  const worker = await mountWorker(main, { host, events: ['workspace.changed'] })

  const bad = await worker.request('ci.setToken', { token: 'bad' })
  assert.equal(bad.ok, false)
  assert.equal(host.data().secrets.apiToken, undefined)

  const good = await worker.request('ci.setToken', { token: 'good' })
  assert.deepEqual(good, { ok: true, data: { user: 'me' } })
  assert.equal(host.data().secrets.apiToken, 'good')

  const ctx = await worker.request('ci.context')
  assert.equal(ctx.slug, 'gh/acme/app')
  assert.equal(ctx.hasToken, true)

  const runs = await worker.request('ci.runs', { slug: 'gh/acme/app', branch: 'main' })
  assert.ok(runs.ok)
  if (runs.ok) {
    assert.equal(runs.data[0].name, 'build')
    assert.equal(runs.data[0].url, 'https://app.circleci.com/pipelines/github/acme/app/42/workflows/w1')
  }
  assert.ok(seen.includes('GET project/gh/acme/app/pipeline?branch=main'))
  await worker.deactivate()
})

test('maps a GitHub remote to a CircleCI slug', async () => {
  const { slugFromRemote } = await import('./model')
  assert.equal(slugFromRemote('git@github.com:acme/app.git'), 'gh/acme/app')
  assert.equal(slugFromRemote('https://bitbucket.org/acme/app'), 'bb/acme/app')
  assert.equal(slugFromRemote('https://gitlab.com/acme/app'), null)
})
