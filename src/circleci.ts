// CircleCI API v2 access for the worker. https://circleci.com/docs/api/v2/
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import type { Job, WorkflowDetail, WorkflowInsight, WorkflowRun } from './model'

const API = 'https://circleci.com/api/v2'

export type Http = (
  method: 'GET' | 'POST',
  url: string,
  token: string,
  body?: unknown
) => Promise<{ status: number; json: unknown }>

/** Swapped out in tests. */
export let http: Http = async (method, url, token, body) => {
  const res = await fetch(url, {
    method,
    headers: {
      'Circle-Token': token,
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000)
  })
  const text = await res.text()
  let json: unknown = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = { message: text.slice(0, 200) }
  }
  return { status: res.status, json }
}

export function setHttp(next: Http): void {
  http = next
}

export class CircleError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

async function call<T>(token: string, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const { status, json } = await http(method, `${API}/${path}`, token, body)
  if (status >= 400) {
    const message = (json as { message?: string } | null)?.message ?? `HTTP ${status}`
    throw new CircleError(message, status)
  }
  return json as T
}

const enc = (slug: string) => slug.split('/').map(encodeURIComponent).join('/')
const ms = (iso: string | null | undefined): number | null => (iso ? Date.parse(iso) || null : null)

/** The project path the CircleCI web app uses: `github/acme/app` for `gh/acme/app`. */
export function webSlug(slug: string): string {
  const [vcs, ...rest] = slug.split('/')
  const v = vcs === 'gh' ? 'github' : vcs === 'bb' ? 'bitbucket' : vcs
  return [v, ...rest].join('/')
}

export function workflowUrl(slug: string, pipelineNumber: number, workflowId: string): string {
  return `https://app.circleci.com/pipelines/${webSlug(slug)}/${pipelineNumber}/workflows/${workflowId}`
}

// ---- token ------------------------------------------------------------------------------------

/** A token from the environment or the CircleCI CLI config, used when none is stored. */
export function ambientToken(): string | null {
  const env = process.env.CIRCLECI_TOKEN || process.env.CIRCLE_TOKEN
  if (env) return env.trim()
  try {
    const yml = readFileSync(`${homedir()}/.circleci/cli.yml`, 'utf8')
    const m = /^token:\s*["']?([^"'\s]+)["']?\s*$/m.exec(yml)
    return m ? m[1] : null
  } catch {
    return null
  }
}

export async function me(token: string): Promise<{ login: string; name: string }> {
  return call(token, 'GET', 'me')
}

// ---- pipelines & workflows ----------------------------------------------------------------------

type ApiPipeline = {
  id: string
  number: number
  state: string
  created_at: string
  trigger?: { type?: string; actor?: { login?: string } }
  vcs?: { branch?: string; tag?: string; revision?: string; commit?: { subject?: string } }
}
type ApiWorkflow = {
  id: string
  name: string
  status: string
  created_at: string
  stopped_at: string | null
  pipeline_id: string
  pipeline_number: number
}

export async function listRuns(
  token: string,
  slug: string,
  opts: { branch?: string | null; pipelines?: number }
): Promise<WorkflowRun[]> {
  const q = opts.branch ? `?branch=${encodeURIComponent(opts.branch)}` : ''
  const page = await call<{ items: ApiPipeline[] }>(token, 'GET', `project/${enc(slug)}/pipeline${q}`)
  const pipelines = (page.items ?? []).slice(0, Math.min(Math.max(opts.pipelines ?? 15, 1), 20))
  const lists = await Promise.all(
    pipelines.map((p) =>
      call<{ items: ApiWorkflow[] }>(token, 'GET', `pipeline/${p.id}/workflow`)
        .then((w) => ({ p, items: w.items ?? [] }))
        .catch(() => ({ p, items: [] as ApiWorkflow[] }))
    )
  )
  const runs: WorkflowRun[] = []
  for (const { p, items } of lists) {
    for (const w of items) runs.push(toRun(slug, p, w))
  }
  return runs.sort((a, b) => b.createdAt - a.createdAt)
}

export function toRun(slug: string, p: ApiPipeline, w: ApiWorkflow): WorkflowRun {
  return {
    id: w.id,
    name: w.name,
    status: w.status,
    createdAt: ms(w.created_at) ?? 0,
    stoppedAt: ms(w.stopped_at),
    pipelineId: p.id,
    pipelineNumber: p.number,
    branch: p.vcs?.branch ?? '',
    tag: p.vcs?.tag ?? null,
    revision: p.vcs?.revision ?? '',
    subject: p.vcs?.commit?.subject ?? '',
    actor: p.trigger?.actor?.login ?? '',
    trigger: p.trigger?.type ?? '',
    url: workflowUrl(slug, p.number, w.id)
  }
}

type ApiJob = {
  id?: string
  name: string
  type: string
  status: string
  job_number?: number
  started_at?: string | null
  stopped_at?: string | null
  approval_request_id?: string
}

export async function workflowDetail(token: string, workflowId: string): Promise<WorkflowDetail> {
  const [w, jobs] = await Promise.all([
    call<ApiWorkflow & { project_slug: string }>(token, 'GET', `workflow/${workflowId}`),
    call<{ items: ApiJob[] }>(token, 'GET', `workflow/${workflowId}/job`)
  ])
  const p = await call<ApiPipeline>(token, 'GET', `pipeline/${w.pipeline_id}`)
  const slug = w.project_slug
  const run = toRun(slug, p, w)
  return {
    workflow: run,
    jobs: (jobs.items ?? []).map(
      (j): Job => ({
        id: j.id ?? null,
        name: j.name,
        type: j.type,
        status: j.status,
        jobNumber: j.job_number ?? null,
        startedAt: ms(j.started_at),
        stoppedAt: ms(j.stopped_at),
        approvalRequestId: j.approval_request_id ?? null,
        url: j.job_number ? `${run.url}/jobs/${j.job_number}` : null
      })
    )
  }
}

export async function workflowAction(
  token: string,
  workflowId: string,
  action: 'rerun' | 'rerun-failed' | 'cancel' | 'approve',
  approvalRequestId?: string
): Promise<void> {
  if (action === 'cancel') await call(token, 'POST', `workflow/${workflowId}/cancel`)
  else if (action === 'approve') {
    if (!approvalRequestId) throw new CircleError('No approval request to approve.', 400)
    await call(token, 'POST', `workflow/${workflowId}/approve/${approvalRequestId}`)
  } else await call(token, 'POST', `workflow/${workflowId}/rerun`, { from_failed: action === 'rerun-failed' })
}

// ---- insights -------------------------------------------------------------------------------------

type ApiInsight = {
  name: string
  window_start?: string
  metrics: {
    success_rate?: number
    total_runs?: number
    failed_runs?: number
    successful_runs?: number
    throughput?: number
    duration_metrics?: { median?: number; p95?: number }
  }
}

export async function insights(token: string, slug: string, branch?: string | null): Promise<WorkflowInsight[]> {
  const q = branch ? `branch=${encodeURIComponent(branch)}` : 'all-branches=true'
  const summary = await call<{ items: ApiInsight[] }>(token, 'GET', `insights/${enc(slug)}/workflows?${q}`)
  const items = summary.items ?? []
  const recents = await Promise.all(
    items.map((i) =>
      call<{ items: { id: string; status: string; branch: string }[] }>(
        token,
        'GET',
        `insights/${enc(slug)}/workflows/${encodeURIComponent(i.name)}?${q}`
      )
        .then((r) => (r.items ?? []).slice(0, 12).map((x) => ({ id: x.id, status: x.status, branch: x.branch })))
        .catch(() => [])
    )
  )
  return items
    .map((i, n) => {
      const m = i.metrics ?? {}
      return {
        name: i.name,
        totalRuns: m.total_runs ?? 0,
        successfulRuns: m.successful_runs ?? 0,
        failedRuns: m.failed_runs ?? 0,
        successRate: m.total_runs ? Math.round((m.success_rate ?? 0) * 100) : null,
        medianSeconds: m.duration_metrics?.median ?? null,
        p95Seconds: m.duration_metrics?.p95 ?? null,
        throughput: m.throughput ?? null,
        windowStart: ms(i.window_start),
        recent: recents[n]
      }
    })
    .sort((a, b) => b.totalRuns - a.totalRuns)
}

// ---- workspace → project ------------------------------------------------------------------------

export function remoteUrl(cwd: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('git', ['remote', 'get-url', 'origin'], { cwd, timeout: 5000 }, (error, stdout) =>
      resolve(error ? null : String(stdout).trim() || null)
    )
  })
}

export function friendlyError(error: unknown): string {
  if (error instanceof CircleError) {
    if (error.status === 401) return 'CircleCI rejected the token (401). Set a new personal API token.'
    if (error.status === 404) return 'Project not found on CircleCI, or the token cannot see it. Check the project slug.'
    if (error.status === 429) return 'CircleCI rate limit reached; try again shortly.'
    return error.message
  }
  const message = error instanceof Error ? error.message : String(error)
  if (/timeout|aborted/i.test(message)) return 'CircleCI did not answer in time.'
  if (/fetch failed|ENOTFOUND|ECONNREFUSED/i.test(message)) return 'Could not reach circleci.com.'
  return message
}
