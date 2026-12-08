// Shared shapes and status helpers for the panel and the worker. No Node, no `orca` runtime.

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

export type ProjectContext = {
  /** CircleCI project slug, e.g. `gh/acme/app` or `circleci/<org-id>/<project-id>`. */
  slug: string | null
  branch: string | null
  source: 'setting' | 'workspace' | 'none'
  workspaceName?: string
  /** Whether a token is available (secret, ~/.circleci/cli.yml or env). */
  hasToken: boolean
  /** Login of the token's user, once checked. */
  user?: string
  error?: string
}

/** One workflow of a pipeline: what the runs table shows a row for. */
export type WorkflowRun = {
  id: string
  name: string
  status: string
  createdAt: number
  stoppedAt: number | null
  pipelineId: string
  pipelineNumber: number
  branch: string
  tag: string | null
  revision: string
  subject: string
  actor: string
  trigger: string
  url: string
}

export type Job = {
  id: string | null
  name: string
  type: string
  status: string
  jobNumber: number | null
  startedAt: number | null
  stoppedAt: number | null
  approvalRequestId: string | null
  url: string | null
}

export type WorkflowDetail = { workflow: WorkflowRun; jobs: Job[] }

export type WorkflowInsight = {
  name: string
  totalRuns: number
  successfulRuns: number
  failedRuns: number
  /** 0–100, or null when CircleCI has no runs in the window. */
  successRate: number | null
  medianSeconds: number | null
  p95Seconds: number | null
  throughput: number | null
  windowStart: number | null
  /** Newest first, at most 12, from the workflow's recent runs. */
  recent: { id: string; status: string; branch: string }[]
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: string }

const ACTIVE = new Set(['running', 'failing', 'on_hold', 'queued', 'not_running', 'blocked', 'created', 'setup'])

export function isActive(status: string): boolean {
  return ACTIVE.has(status)
}

export function stateOf(status: string): string {
  switch (status) {
    case 'success':
      return 'passed'
    case 'failed':
    case 'error':
    case 'infrastructure_fail':
    case 'timedout':
      return status === 'timedout' ? 'timed out' : status === 'error' ? 'error' : 'failed'
    case 'failing':
      return 'failing'
    case 'running':
      return 'running'
    case 'on_hold':
      return 'on hold'
    case 'canceled':
    case 'terminated-unknown':
      return 'canceled'
    case 'not_run':
      return 'not run'
    case 'queued':
    case 'not_running':
    case 'blocked':
    case 'created':
    case 'setup':
      return 'queued'
    case 'unauthorized':
      return 'unauthorized'
    default:
      return status.replace(/_/g, ' ')
  }
}

export function toneOf(status: string): Tone {
  const s = stateOf(status)
  if (s === 'passed') return 'success'
  if (s === 'failed' || s === 'error' || s === 'timed out' || s === 'failing' || s === 'unauthorized') return 'danger'
  if (s === 'running' || s === 'queued' || s === 'on hold') return 'warning'
  return 'neutral'
}

export function glyphOf(status: string): string {
  const s = stateOf(status)
  if (s === 'passed') return '✓'
  if (s === 'failed' || s === 'error' || s === 'timed out' || s === 'unauthorized') return '✗'
  if (s === 'failing') return '◐'
  if (s === 'running') return '●'
  if (s === 'on hold') return '⏸'
  if (s === 'queued') return '○'
  if (s === 'canceled') return '⊘'
  if (s === 'not run') return '–'
  return '•'
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '—'
  const s = Math.round(seconds)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  const rem = s % 60
  if (m < 60) return rem ? `${m}m ${rem}s` : `${m}m`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

export function spanSeconds(start: number | null, end: number | null): number | null {
  if (!start || !end) return null
  return Math.max(0, (end - start) / 1000)
}

/** `gh/owner/repo` or `bb/owner/repo` from a git remote URL; null for other hosts. */
export function slugFromRemote(url: string): string | null {
  const t = url.trim()
  const m =
    /^(?:git@|ssh:\/\/git@)(github\.com|bitbucket\.org)[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(t) ??
    /^(?:https?|git):\/\/(?:[^@/\s]+@)?(github\.com|bitbucket\.org)\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(t)
  if (!m) return null
  const vcs = m[1].toLowerCase() === 'github.com' ? 'gh' : 'bb'
  return `${vcs}/${m[2]}/${m[3]}`
}

export function isSlug(value: string): boolean {
  return /^(gh|github|bb|bitbucket|circleci)\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value.trim())
}
