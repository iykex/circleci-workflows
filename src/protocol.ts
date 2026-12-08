// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type { ProjectContext, Result, WorkflowDetail, WorkflowInsight, WorkflowRun } from './model'

export {}

declare module 'orca' {
  interface PluginRequests {
    /** Project slug and branch to show, and whether a token is set up. */
    'ci.context': { output: ProjectContext }
    /** Checks a personal API token against CircleCI and stores it in the plugin's secrets. */
    'ci.setToken': { input: { token: string }; output: Result<{ user: string }> }
    /** Forgets the stored token. */
    'ci.clearToken': { output: Result<null> }
    /** Workflows of the newest pipelines, newest first. */
    'ci.runs': { input: { slug: string; branch?: string | null; pipelines?: number }; output: Result<WorkflowRun[]> }
    /** Per-workflow success rate and durations from CircleCI Insights. */
    'ci.insights': { input: { slug: string; branch?: string | null }; output: Result<WorkflowInsight[]> }
    /** One workflow with its jobs. */
    'ci.workflow': { input: { workflowId: string }; output: Result<WorkflowDetail> }
    /** Re-run (all, or from failed), cancel, or approve a held job. */
    'ci.action': {
      input: { workflowId: string; action: 'rerun' | 'rerun-failed' | 'cancel' | 'approve'; approvalRequestId?: string }
      output: Result<null>
    }
  }
  interface PluginPanelEvents {
    /** The worker's poll saw this project's workflows change: the panel refetches. */
    'ci.changed': { slug: string; branch: string | null }
    /** The token was saved or cleared: the panel re-reads its context. */
    'ci.tokenChanged': { hasToken: boolean }
  }
}
