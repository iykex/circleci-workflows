// The plugin's worker: answers the panel and, because the plugin has a status bar item, keeps
// running while enabled, polling the focused workspace's latest CircleCI workflows.
import type { OrcaWorkerApi } from 'orca/worker'
import {
  ambientToken,
  friendlyError,
  insights,
  listRuns,
  me,
  remoteUrl,
  workflowAction,
  workflowDetail
} from './circleci'
import { fixtureDetail, fixtureInsights, fixtureRuns } from './fixtures'
import type { ProjectContext, Result, WorkflowRun } from './model'
import { glyphOf, isActive, isSlug, slugFromRemote, stateOf, toneOf } from './model'

const STATUS_ITEM = 'ci-status'
const TOKEN_KEY = 'apiToken'

let timer: ReturnType<typeof setInterval> | undefined

type Settings = { project: string; refreshSeconds: number; notify: boolean }

async function readSettings(orca: OrcaWorkerApi): Promise<Settings> {
  const all = (await orca.settings.get().catch(() => ({}))) as Record<string, unknown>
  const num = Number(all.refreshSeconds)
  return {
    project: typeof all.project === 'string' ? all.project : '',
    refreshSeconds: Number.isFinite(num) && num >= 15 ? num : 60,
    notify: all.notify !== false
  }
}

async function fixtureMode(orca: OrcaWorkerApi): Promise<boolean> {
  return (await orca.storage.get('fixture').catch(() => null)) === true
}

async function token(orca: OrcaWorkerApi): Promise<string | null> {
  const stored = await orca.secrets.get(TOKEN_KEY).catch(() => null)
  return stored || ambientToken()
}

async function withToken<T>(orca: OrcaWorkerApi, fn: (t: string) => Promise<T>): Promise<Result<T>> {
  const t = await token(orca)
  if (!t) return { ok: false as const, error: 'No CircleCI API token. Add one in the panel.' }
  try {
    return { ok: true as const, data: await fn(t) }
  } catch (error) {
    return { ok: false as const, error: friendlyError(error) }
  }
}

/** Workspace id -> project slug (or null), so the poll doesn't run git every time. */
const slugCache = new Map<string, string | null>()
let cachedUser: { token: string; login: string } | null = null

export async function resolveContext(orca: OrcaWorkerApi): Promise<ProjectContext> {
  if (await fixtureMode(orca))
    return { slug: 'gh/acme/app', branch: 'main', source: 'workspace', workspaceName: 'app', hasToken: true, user: 'octocat' }
  const t = await token(orca)
  const hasToken = Boolean(t)
  const user = t && cachedUser?.token === t ? cachedUser.login : undefined
  const settings = await readSettings(orca)
  const ctx = await orca.host.call('workspace.readContext').catch(() => null)
  const branch = ctx?.branch ? ctx.branch.replace(/^refs\/heads\//, '') : null
  const base = { branch, hasToken, user, workspaceName: ctx?.displayName }

  if (settings.project.trim()) {
    if (!isSlug(settings.project))
      return { ...base, slug: null, source: 'setting', error: `The project setting "${settings.project}" is not a slug like gh/owner/repo.` }
    return { ...base, slug: settings.project.trim(), source: 'setting' }
  }
  if (!ctx?.workspaceId)
    return { ...base, slug: null, source: 'none', error: 'Focus a workspace, or set a project slug in Settings → Plugins → CircleCI Workflows.' }

  let slug = slugCache.get(ctx.workspaceId)
  if (slug === undefined) {
    const list = await orca.host.call('workspace.list').catch(() => null)
    const ws = list?.workspaces.find((w) => w.id === ctx.workspaceId)
    if (ws && ws.hostId && ws.hostId !== 'local')
      return { ...base, slug: null, source: 'none', error: 'This workspace is on a remote host; set the project slug in Settings.' }
    const remote = ws ? await remoteUrl(ws.path) : null
    slug = remote ? slugFromRemote(remote) : null
    slugCache.set(ctx.workspaceId, slug)
  }
  if (!slug)
    return { ...base, slug: null, source: 'none', error: `"${ctx.displayName}" has no GitHub or Bitbucket origin remote. Set a project slug in Settings for GitLab or GitHub App projects.` }
  return { ...base, slug, source: 'workspace' }
}

async function setStatus(orca: OrcaWorkerApi, params: Record<string, unknown>): Promise<void> {
  await orca.host.call('statusBar.update', { id: STATUS_ITEM, ...params } as never).catch(() => {})
}

export default function activate(orca: OrcaWorkerApi): void {
  // Orca accepts only plain JSON: drop fields left undefined.
  orca.panels.handle('ci.context', async () => JSON.parse(JSON.stringify(await resolveContext(orca))))

  orca.panels.handle('ci.setToken', async ({ token: raw }) => {
    const value = raw.trim()
    if (!value) return { ok: false as const, error: 'Paste a token first.' }
    try {
      const user = await me(value)
      await orca.secrets.set(TOKEN_KEY, value)
      cachedUser = { token: value, login: user.login }
      orca.panels.post('ci.tokenChanged', { hasToken: true })
      void poll()
      return { ok: true as const, data: { user: user.login } }
    } catch (error) {
      return { ok: false as const, error: friendlyError(error) }
    }
  })

  orca.panels.handle('ci.clearToken', async () => {
    await orca.secrets.delete(TOKEN_KEY).catch(() => {})
    cachedUser = null
    orca.panels.post('ci.tokenChanged', { hasToken: Boolean(ambientToken()) })
    void poll()
    return { ok: true as const, data: null }
  })

  orca.panels.handle('ci.runs', async ({ slug, branch, pipelines }) => {
    if (await fixtureMode(orca)) return { ok: true as const, data: fixtureRuns.filter((r) => !branch || r.branch === branch) }
    return withToken(orca, (t) => listRuns(t, slug, { branch, pipelines }))
  })

  orca.panels.handle('ci.insights', async ({ slug, branch }) => {
    if (await fixtureMode(orca)) return { ok: true as const, data: fixtureInsights }
    return withToken(orca, (t) => insights(t, slug, branch))
  })

  orca.panels.handle('ci.workflow', async ({ workflowId }) => {
    if (await fixtureMode(orca)) return { ok: true as const, data: fixtureDetail(workflowId) }
    return withToken(orca, (t) => workflowDetail(t, workflowId))
  })

  orca.panels.handle('ci.action', async ({ workflowId, action, approvalRequestId }) => {
    if (await fixtureMode(orca)) return { ok: true as const, data: null }
    const result = await withToken(orca, (t) => workflowAction(t, workflowId, action, approvalRequestId))
    if (result.ok) setTimeout(() => void poll(), 3000)
    return result.ok ? { ok: true as const, data: null } : result
  })

  orca.commands.register('circleci-workflows.refresh', async () => {
    await poll()
    return 'Refreshed CircleCI status.'
  })

  // ---- Status bar poll ---------------------------------------------------------------------
  let lastKey = ''
  let lastSignature = ''
  let lastStates = new Map<string, string>()
  let polling = false

  async function poll(): Promise<void> {
    if (polling) return
    polling = true
    try {
      const ctx = await resolveContext(orca)
      if (!ctx.slug) {
        await setStatus(orca, { text: 'CircleCI: no project', icon: 'activity', tone: 'neutral', tooltip: ctx.error ?? 'No project', visible: true })
        return
      }
      const t = (await fixtureMode(orca)) ? 'fixture' : await token(orca)
      if (!t) {
        await setStatus(orca, { text: 'CircleCI: add token', icon: 'warning', tone: 'neutral', tooltip: 'Open the CircleCI panel and add a personal API token.', visible: true })
        return
      }
      const key = `${ctx.slug}@${ctx.branch ?? ''}`
      const runs: WorkflowRun[] =
        t === 'fixture' ? fixtureRuns.filter((r) => r.branch === ctx.branch) : await listRuns(t, ctx.slug, { branch: ctx.branch, pipelines: 5 })

      await updateStatusBar(ctx, runs)

      const signature = runs.map((r) => `${r.id}:${r.status}`).join(',')
      if (key === lastKey && signature !== lastSignature) {
        orca.panels.post('ci.changed', { slug: ctx.slug, branch: ctx.branch })
        await notifyFinished(ctx, runs)
      }
      lastKey = key
      lastSignature = signature
      lastStates = new Map(runs.map((r) => [r.id, r.status]))
    } catch (error) {
      await setStatus(orca, { text: 'CircleCI: error', icon: 'warning', tone: 'warning', tooltip: friendlyError(error), visible: true })
    } finally {
      polling = false
    }
  }

  async function updateStatusBar(ctx: ProjectContext, runs: WorkflowRun[]): Promise<void> {
    if (!runs.length) {
      await setStatus(orca, { text: `CircleCI: no runs`, icon: 'activity', tone: 'neutral', tooltip: `${ctx.slug} — no pipelines on ${ctx.branch ?? 'any branch'}`, visible: true })
      return
    }
    // The newest pipeline's workflows decide the branch's health.
    const newest = runs[0].pipelineId
    const heads = runs.filter((r) => r.pipelineId === newest)
    const failing = heads.filter((r) => toneOf(r.status) === 'danger')
    const held = heads.filter((r) => r.status === 'on_hold')
    const running = heads.filter((r) => isActive(r.status) && r.status !== 'on_hold')
    const tone = failing.length ? 'danger' : running.length || held.length ? 'warning' : 'success'
    const icon = failing.length ? 'error' : running.length ? 'play' : held.length ? 'pause' : 'check'
    const label = failing.length ? `${failing.length} failing` : running.length ? `${running.length} running` : held.length ? 'on hold' : 'passing'
    const tooltip = [`${ctx.slug} @ ${ctx.branch ?? '—'} · pipeline #${runs[0].pipelineNumber}`, ...heads.map((r) => `${glyphOf(r.status)} ${r.name}: ${stateOf(r.status)}`)].join('\n')
    await setStatus(orca, { text: `CircleCI ${label}`, icon, tone, tooltip: tooltip.slice(0, 900), visible: true })
  }

  async function notifyFinished(ctx: ProjectContext, runs: WorkflowRun[]): Promise<void> {
    if (!(await readSettings(orca)).notify) return
    for (const r of runs) {
      const before = lastStates.get(r.id)
      const nowState = stateOf(r.status)
      const beforeState = before ? stateOf(before) : null
      const finished = before && isActive(before) && !isActive(r.status)
      const nowHeld = before && before !== 'on_hold' && r.status === 'on_hold'
      if ((finished || nowHeld) && beforeState !== nowState) {
        await orca.host
          .call('notifications.show', { title: `${r.name} ${nowState}`, body: `${ctx.slug} @ ${r.branch} — ${r.subject}`.slice(0, 200) })
          .catch(() => {})
      }
    }
  }

  async function schedule(): Promise<void> {
    if (timer) clearInterval(timer)
    const { refreshSeconds } = await readSettings(orca)
    timer = setInterval(() => void poll(), refreshSeconds * 1000)
  }

  orca.events.on('workspace.changed', () => void poll())
  orca.settings.onDidChange(() => {
    slugCache.clear()
    void schedule()
    void poll()
  })

  // Learn who the token belongs to, for the panel header.
  void token(orca).then(async (t) => {
    if (!t) return
    try {
      cachedUser = { token: t, login: (await me(t)).login }
    } catch {
      /* the panel shows the error when it calls */
    }
  })

  void schedule()
  void poll()
}

export function deactivate(): void {
  if (timer) clearInterval(timer)
  timer = undefined
  slugCache.clear()
}
