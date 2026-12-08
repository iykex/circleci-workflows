// Sample data the worker serves when storage holds `fixture: true` (for `orca plugin check`).
import type { Job, WorkflowDetail, WorkflowInsight, WorkflowRun } from './model'

const NOW = Date.UTC(2026, 11, 8, 15, 0, 0)
const min = 60_000
const SLUG = 'github/acme/app'

function wf(i: number, name: string, status: string, num: number, branch: string, ageMin: number, durMin: number): WorkflowRun {
  const createdAt = NOW - ageMin * min
  const id = `wf-${i}`
  return {
    id,
    name,
    status,
    createdAt,
    stoppedAt: durMin ? createdAt + durMin * min : null,
    pipelineId: `p-${num}`,
    pipelineNumber: num,
    branch,
    tag: null,
    revision: `0f3a${i}c9e1b2d`,
    subject: ['Fix flaky login test', 'Bump deps', 'Add CI panel', 'Refactor API client'][num % 4],
    actor: 'octocat',
    trigger: 'webhook',
    url: `https://app.circleci.com/pipelines/${SLUG}/${num}/workflows/${id}`
  }
}

export const fixtureRuns: WorkflowRun[] = [
  wf(0, 'build-test', 'running', 212, 'main', 2, 0),
  wf(1, 'deploy', 'on_hold', 212, 'main', 2, 0),
  wf(2, 'build-test', 'failed', 211, 'feature/ci-panel', 40, 9),
  wf(3, 'build-test', 'success', 210, 'main', 95, 8),
  wf(4, 'deploy', 'success', 210, 'main', 95, 4),
  wf(5, 'nightly', 'success', 209, 'main', 600, 22),
  wf(6, 'build-test', 'canceled', 208, 'main', 720, 2)
]

export const fixtureInsights: WorkflowInsight[] = [
  { name: 'build-test', totalRuns: 148, successfulRuns: 131, failedRuns: 17, successRate: 89, medianSeconds: 486, p95Seconds: 790, throughput: 4.9, windowStart: NOW - 30 * 24 * 60 * min, recent: ['success', 'failed', 'success', 'success', 'canceled', 'success', 'success', 'failed', 'success', 'success', 'success', 'success'].map((status, i) => ({ id: `r${i}`, status, branch: 'main' })) },
  { name: 'deploy', totalRuns: 52, successfulRuns: 51, failedRuns: 1, successRate: 98, medianSeconds: 240, p95Seconds: 300, throughput: 1.7, windowStart: NOW - 30 * 24 * 60 * min, recent: Array.from({ length: 10 }, (_, i) => ({ id: `d${i}`, status: i === 6 ? 'failed' : 'success', branch: 'main' })) },
  { name: 'nightly', totalRuns: 30, successfulRuns: 21, failedRuns: 9, successRate: 70, medianSeconds: 1320, p95Seconds: 1800, throughput: 1, windowStart: NOW - 30 * 24 * 60 * min, recent: Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, status: i % 3 === 0 ? 'failed' : 'success', branch: 'main' })) }
]

function job(n: number, name: string, status: string, startMin: number, durMin: number, type = 'build'): Job {
  const startedAt = type === 'approval' ? null : NOW - 30 * min + startMin * min
  return {
    id: `job-${n}`,
    name,
    type,
    status,
    jobNumber: type === 'approval' ? null : 900 + n,
    startedAt,
    stoppedAt: startedAt && durMin ? startedAt + durMin * min : null,
    approvalRequestId: type === 'approval' ? `appr-${n}` : null,
    url: type === 'approval' ? null : `https://app.circleci.com/pipelines/${SLUG}/211/workflows/wf-2/jobs/${900 + n}`
  }
}

export function fixtureDetail(workflowId: string): WorkflowDetail {
  const workflow = fixtureRuns.find((r) => r.id === workflowId) ?? fixtureRuns[2]
  const jobs =
    workflow.name === 'deploy'
      ? [job(1, 'build-image', 'success', 0, 3), job(2, 'hold-for-approval', 'on_hold', 0, 0, 'approval'), job(3, 'deploy-prod', 'blocked', 0, 0)]
      : [job(1, 'checkout', 'success', 0, 1), job(2, 'lint', 'success', 1, 2), job(3, 'unit-tests', 'failed', 1, 6), job(4, 'integration', 'success', 1, 8), job(5, 'build-docs', 'not_run', 0, 0)]
  return { workflow, jobs }
}
