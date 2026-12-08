// CircleCI for the focused workspace: recent pipelines' workflows, Insights health, and a
// workflow's jobs with re-run, cancel and approve.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Card,
  Code,
  EmptyState,
  Heading,
  IconButton,
  Input,
  KeyValue,
  Link,
  on,
  plugin,
  Progress,
  read,
  RelativeTime,
  Row,
  set,
  shell,
  Skeleton,
  Stack,
  Switch,
  Tab,
  Table,
  Tabs,
  Text,
  type PanelContext,
  type TableRow
} from 'orca'
import type { Job, ProjectContext, WorkflowDetail, WorkflowInsight, WorkflowRun } from './model'
import { formatDuration, glyphOf, isActive, spanSeconds, stateOf, toneOf } from './model'

type Loadable<T> = { state: 'idle' | 'loading' } | { state: 'ok'; data: T } | { state: 'error'; error: string }

const TOKEN_URL = 'https://app.circleci.com/settings/user/tokens'

const context = atom<ProjectContext | null>(null)
const runs = atom<Loadable<WorkflowRun[]>>({ state: 'idle' })
const health = atom<Loadable<WorkflowInsight[]>>({ state: 'idle' })
const detail = atom<Loadable<WorkflowDetail>>({ state: 'idle' })
const selected = atom<string | null>(null)
const busy = atom<string | null>(null)
const notice = atom<{ tone: 'success' | 'danger'; text: string } | null>(null)
const tokenDraft = atom('')
const tokenError = atom<string | null>(null)
const editingToken = atom(false)

const tab = atom('tab', 'runs', { persist: 'plugin' })
const branchOnly = atom('branchOnly', false, { persist: 'plugin' })

const fail = (e: Error) => ({ ok: false as const, error: e.message })

// ---- data -------------------------------------------------------------------------------------

async function loadContext(): Promise<void> {
  const ctx = await plugin.request('ci.context').catch((e: Error) => ({
    slug: null,
    branch: null,
    source: 'none' as const,
    hasToken: false,
    error: e.message
  }))
  const before = read(context)
  set(context, ctx)
  if (before?.slug !== ctx.slug) set(selected, null)
  if (ctx.slug && ctx.hasToken) await Promise.all([loadRuns(), loadHealth()])
}

async function loadRuns(quiet = false): Promise<void> {
  const ctx = read(context)
  if (!ctx?.slug || !ctx.hasToken) return
  if (!quiet || read(runs).state !== 'ok') set(runs, { state: 'loading' })
  const answer = await plugin
    .request('ci.runs', { slug: ctx.slug, branch: read(branchOnly) ? ctx.branch : null, pipelines: 15 }, { timeoutMs: 60_000 })
    .catch(fail)
  set(runs, answer.ok ? { state: 'ok', data: answer.data } : { state: 'error', error: answer.error })
}

async function loadHealth(quiet = false): Promise<void> {
  const ctx = read(context)
  if (!ctx?.slug || !ctx.hasToken) return
  if (!quiet || read(health).state !== 'ok') set(health, { state: 'loading' })
  const answer = await plugin
    .request('ci.insights', { slug: ctx.slug, branch: read(branchOnly) ? ctx.branch : null }, { timeoutMs: 60_000 })
    .catch(fail)
  set(health, answer.ok ? { state: 'ok', data: answer.data } : { state: 'error', error: answer.error })
}

async function loadDetail(id: string, quiet = false): Promise<void> {
  if (!quiet) set(detail, { state: 'loading' })
  const answer = await plugin.request('ci.workflow', { workflowId: id }).catch(fail)
  if (read(selected) !== id) return
  set(detail, answer.ok ? { state: 'ok', data: answer.data } : { state: 'error', error: answer.error })
}

function openWorkflow(id: string): void {
  set(selected, id)
  set(notice, null)
  void loadDetail(id)
}

function refreshAll(): void {
  const id = read(selected)
  if (id !== null) void loadDetail(id)
  void loadContext()
}

async function saveToken(): Promise<void> {
  set(busy, 'token')
  set(tokenError, null)
  const answer = await plugin.request('ci.setToken', { token: read(tokenDraft) }).catch(fail)
  set(busy, null)
  if (!answer.ok) {
    set(tokenError, answer.error)
    return
  }
  set(tokenDraft, '')
  set(editingToken, false)
  await loadContext()
}

async function clearToken(): Promise<void> {
  await plugin.request('ci.clearToken').catch(fail)
  set(editingToken, false)
  await loadContext()
}

async function act(workflowId: string, action: 'rerun' | 'rerun-failed' | 'cancel' | 'approve', approvalRequestId?: string): Promise<void> {
  set(busy, action)
  const answer = await plugin.request('ci.action', { workflowId, action, approvalRequestId }).catch(fail)
  set(busy, null)
  const verb = { rerun: 'Re-run started', 'rerun-failed': 'Re-running from failed', cancel: 'Cancel requested', approve: 'Approved' }[action]
  set(notice, answer.ok ? { tone: 'success', text: `${verb}.` } : { tone: 'danger', text: answer.error })
  if (answer.ok) {
    void loadDetail(workflowId, true)
    void loadRuns(true)
  }
}

function openUrl(url: string): void {
  void shell.openExternal(url).catch(() => {})
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('ci.changed', (payload) => {
      if (payload.slug !== read(context)?.slug) return
      void loadRuns(true)
      const id = read(selected)
      if (id !== null) void loadDetail(id, true)
    }),
    plugin.on('ci.tokenChanged', () => void loadContext()),
    on('workspace.changed', () => void loadContext())
  )
  void loadContext()
}

// ---- views ------------------------------------------------------------------------------------

function TokenSetup({ replacing }: { replacing: boolean }) {
  const err = read(tokenError)
  return (
    <Card title={replacing ? 'Change CircleCI token' : 'Connect CircleCI'} description="A personal API token lets the panel read pipelines and re-run, cancel or approve workflows.">
      <Stack gap="sm">
        <Text size="sm">
          Create one at <Link onPress={() => openUrl(TOKEN_URL)}>CircleCI → User settings → Personal API Tokens</Link>, then paste it here. It is kept in Orca's encrypted secrets.
        </Text>
        <Input
          label="Personal API token"
          type="password"
          placeholder="CCIPAT_…"
          value={read(tokenDraft)}
          invalid={Boolean(err)}
          onChange={(v) => set(tokenDraft, v)}
          onSubmit={() => void saveToken()}
        />
        {err && <Text tone="danger" size="sm">{err}</Text>}
        <Row gap="xs">
          <Button icon="check" disabled={!read(tokenDraft).trim() || read(busy) === 'token'} onPress={saveToken}>
            {read(busy) === 'token' ? 'Checking…' : 'Save token'}
          </Button>
          {replacing && (
            <Button variant="ghost" onPress={() => set(editingToken, false)}>
              Cancel
            </Button>
          )}
          {replacing && (
            <Button variant="ghost" tone="danger" icon="delete" onPress={clearToken}>
              Remove token
            </Button>
          )}
        </Row>
      </Stack>
    </Card>
  )
}

function Summary({ list }: { list: WorkflowRun[] }) {
  const count = (t: string) => list.filter((r) => toneOf(r.status) === t).length
  const held = list.filter((r) => r.status === 'on_hold').length
  return (
    <Row gap="xs" wrap>
      <Badge tone={count('success') ? 'success' : 'neutral'}>{count('success')} passed</Badge>
      <Badge tone={count('danger') ? 'danger' : 'neutral'}>{count('danger')} failed</Badge>
      <Badge tone={count('warning') - held ? 'warning' : 'neutral'}>{count('warning') - held} active</Badge>
      {held > 0 && <Badge tone="warning">{held} on hold</Badge>}
    </Row>
  )
}

function RunsTab() {
  const ctx = read(context)
  const data = read(runs)
  const list = data.state === 'ok' ? data.data : []
  const rows: TableRow[] = list.map((r) => ({
    key: r.id,
    cells: {
      state: `${glyphOf(r.status)} ${stateOf(r.status)}`,
      workflow: r.name,
      pipeline: `#${r.pipelineNumber}`,
      branch: r.tag ? `tag ${r.tag}` : r.branch,
      subject: r.subject,
      when: { type: 'relative', at: r.createdAt, format: 'short' },
      took: r.stoppedAt ? formatDuration(spanSeconds(r.createdAt, r.stoppedAt)) : isActive(r.status) ? { type: 'relative', at: r.createdAt, format: 'duration' } : '—'
    }
  }))
  return (
    <Stack gap="sm">
      {data.state === 'error' ? (
        <Callout tone="danger" title="Couldn't load pipelines" icon="error">
          <Text>{data.error}</Text>
        </Callout>
      ) : (
        <Stack gap="sm">
          {data.state === 'ok' && list.length > 0 && <Summary list={list} />}
          <Table
            label="Workflows"
            columns={[
              { key: 'state', label: 'Status', width: 'sm' },
              { key: 'workflow', label: 'Workflow', minWidth: 'sm' },
              { key: 'pipeline', label: '#', width: 'xs', hideBelow: 'sm' },
              { key: 'subject', label: 'Commit', hideBelow: 'md' },
              { key: 'branch', label: 'Branch', hideBelow: 'md' },
              { key: 'when', label: 'When', width: 'sm', align: 'end' },
              { key: 'took', label: 'Took', width: 'xs', align: 'end', hideBelow: 'sm' }
            ]}
            rows={rows}
            loading={data.state === 'loading' || data.state === 'idle'}
            emptyText={ctx?.branch && read(branchOnly) ? `No pipelines on ${ctx.branch}.` : 'No pipelines yet.'}
            maxHeight="lg"
            selectionMode="single"
            onSelectionChange={({ keys }) => keys[0] && openWorkflow(keys[0])}
            onRowAction={({ key }) => openWorkflow(key)}
          />
          <Text muted size="xs">
            The workflows of the last 15 pipelines. Select one to see its jobs.
          </Text>
        </Stack>
      )}
    </Stack>
  )
}

function RecentStrip({ recent }: { recent: WorkflowInsight['recent'] }) {
  if (!recent.length) return <Text muted size="xs">No recent runs</Text>
  return (
    <Row gap="xs" wrap>
      {[...recent].reverse().map((r) => (
        <Badge tone={toneOf(r.status)}>{glyphOf(r.status)}</Badge>
      ))}
    </Row>
  )
}

function HealthTab() {
  const data = read(health)
  const ctx = read(context)
  if (data.state === 'error')
    return (
      <Callout tone="danger" title="Couldn't load Insights" icon="error">
        <Text>{data.error}</Text>
      </Callout>
    )
  if (data.state !== 'ok') return <Skeleton shape="block" lines={4} label="Loading Insights" />
  if (!data.data.length)
    return <EmptyState icon="bar-chart-3" title="No Insights yet" description="CircleCI has no workflow runs for this project in the last 90 days." />
  return (
    <Stack gap="sm">
      <Text muted size="xs">
        CircleCI Insights for {read(branchOnly) && ctx?.branch ? ctx.branch : 'all branches'}, last 90 days.
      </Text>
      {data.data.map((w) => (
        <Card title={w.name}>
          <Stack gap="sm">
            <Row gap="xs" wrap align="center">
              <Badge tone={w.successRate === null ? 'neutral' : w.successRate >= 90 ? 'success' : w.successRate >= 70 ? 'warning' : 'danger'}>
                {w.successRate === null ? 'no data' : `${w.successRate}% pass`}
              </Badge>
              <Text muted size="xs">
                {w.totalRuns} runs · {w.failedRuns} failed
              </Text>
            </Row>
            {w.successRate !== null && <Progress label={`${w.name} success rate`} labelHidden value={w.successRate} />}
            <KeyValue
              items={[
                { label: 'Median', value: formatDuration(w.medianSeconds) },
                { label: 'p95', value: formatDuration(w.p95Seconds) },
                { label: 'Runs / day', value: w.throughput === null ? '—' : w.throughput.toFixed(1) }
              ]}
            />
            <RecentStrip recent={w.recent} />
          </Stack>
        </Card>
      ))}
    </Stack>
  )
}

/** A Gantt-style bar per job: where it started and how long it ran within the workflow. */
function Timeline({ jobs }: { jobs: Job[] }) {
  const timed = jobs.filter((j) => j.startedAt)
  if (!timed.length) return <Text muted size="xs">No job has started yet.</Text>
  const now = Date.now()
  const start = Math.min(...timed.map((j) => j.startedAt as number))
  const end = Math.max(...timed.map((j) => j.stoppedAt ?? now))
  const span = Math.max(end - start, 1)
  return (
    <Stack gap="xs">
      {timed.map((j) => {
        const offset = Math.min((((j.startedAt as number) - start) / span) * 100, 98.5)
        const width = Math.min(Math.max((((j.stoppedAt ?? now) - (j.startedAt as number)) / span) * 100, 1.5), 100 - offset)
        const tone = toneOf(j.status)
        return (
          <Stack gap="none">
            <Row justify="between" gap="sm">
              <Text size="xs" truncate>
                {glyphOf(j.status)} {j.name}
              </Text>
              <Text size="xs" muted>
                {j.stoppedAt ? formatDuration(spanSeconds(j.startedAt, j.stoppedAt)) : stateOf(j.status)}
              </Text>
            </Row>
            <Box direction="row" width="100%" height={6} radius="full" background="muted">
              {offset > 0 && <Box width={`${offset}%`} height={6} />}
              <Box width={`${width}%`} height={6} radius="full" background={tone === 'neutral' ? 'accent' : tone} />
            </Box>
          </Stack>
        )
      })}
      <Row justify="between">
        <Text size="xs" muted>0s</Text>
        <Text size="xs" muted>{formatDuration(span / 1000)}</Text>
      </Row>
    </Stack>
  )
}

function DetailView() {
  const data = read(detail)
  const back = (
    <IconButton
      icon="collapse"
      label="Back to workflows"
      tooltip="Back to workflows"
      variant="ghost"
      onPress={() => {
        set(selected, null)
        set(detail, { state: 'idle' })
        set(notice, null)
      }}
    />
  )
  if (data.state === 'error')
    return (
      <Stack gap="sm">
        <Row>{back}</Row>
        <Callout tone="danger" title="Couldn't load the workflow" icon="error">
          <Text>{data.error}</Text>
        </Callout>
      </Stack>
    )
  if (data.state !== 'ok')
    return (
      <Stack gap="sm">
        <Row>{back}</Row>
        <Skeleton shape="block" lines={6} label="Loading workflow" />
      </Stack>
    )
  const { workflow: w, jobs } = data.data
  const active = isActive(w.status)
  const failed = toneOf(w.status) === 'danger' && !active
  const approvals = jobs.filter((j) => j.type === 'approval' && j.status === 'on_hold' && j.approvalRequestId)
  const msg = read(notice)
  const working = read(busy) !== null
  const jobRows: TableRow[] = jobs.map((j) => ({
    key: j.id ?? j.name,
    cells: {
      state: `${glyphOf(j.status)} ${stateOf(j.status)}`,
      job: j.type === 'approval' ? `${j.name} (approval)` : j.name,
      took: j.stoppedAt ? formatDuration(spanSeconds(j.startedAt, j.stoppedAt)) : j.startedAt ? { type: 'relative', at: j.startedAt, format: 'duration' } : '—'
    }
  }))
  return (
    <Stack gap="md">
      <Row gap="xs" align="center">
        {back}
        <Heading level={2}>{w.name}</Heading>
        <Badge tone={toneOf(w.status)}>
          {glyphOf(w.status)} {stateOf(w.status)}
        </Badge>
      </Row>
      <Text weight="medium">{w.subject || `Pipeline #${w.pipelineNumber}`}</Text>
      {msg && (
        <Callout tone={msg.tone} icon={msg.tone === 'success' ? 'check' : 'error'}>
          <Text>{msg.text}</Text>
        </Callout>
      )}
      {approvals.map((j) => (
        <Callout tone="warning" icon="pause" title={`${j.name} is waiting for approval`}>
          <Row gap="xs">
            <Button size="sm" icon="check" disabled={working} onPress={() => act(w.id, 'approve', j.approvalRequestId ?? undefined)}>
              Approve
            </Button>
          </Row>
        </Callout>
      ))}
      <Row gap="xs" wrap>
        <Button size="sm" icon="open-external" variant="outline" onPress={() => openUrl(w.url)}>
          Open in CircleCI
        </Button>
        {failed && (
          <Button size="sm" icon="refresh" tone="danger" disabled={working} onPress={() => act(w.id, 'rerun-failed')}>
            Re-run from failed
          </Button>
        )}
        {!active && (
          <Button size="sm" icon="refresh" variant="ghost" disabled={working} onPress={() => act(w.id, 'rerun')}>
            Re-run all
          </Button>
        )}
        {active && (
          <Button size="sm" icon="stop" tone="danger" variant="outline" disabled={working} onPress={() => act(w.id, 'cancel')}>
            Cancel
          </Button>
        )}
      </Row>
      <KeyValue
        items={[
          { label: 'Pipeline', value: `#${w.pipelineNumber}` },
          { label: w.tag ? 'Tag' : 'Branch', value: w.tag ?? w.branch, code: true },
          { label: 'Commit', value: w.revision.slice(0, 7), code: true },
          { label: 'Trigger', value: [w.trigger, w.actor].filter(Boolean).join(' · ') },
          { label: 'Duration', value: w.stoppedAt ? formatDuration(spanSeconds(w.createdAt, w.stoppedAt)) : active ? 'running' : '—' }
        ]}
      />
      <Text muted size="xs">
        Created <RelativeTime at={w.createdAt} />
      </Text>
      <Heading level={3}>Timeline</Heading>
      <Timeline jobs={jobs} />
      <Heading level={3}>Jobs</Heading>
      <Table
        label="Jobs"
        columns={[
          { key: 'state', label: 'Status', width: 'sm' },
          { key: 'job', label: 'Job', minWidth: 'sm' },
          { key: 'took', label: 'Took', width: 'xs', align: 'end' }
        ]}
        rows={jobRows}
        emptyText="No jobs yet."
        maxHeight="md"
        onRowAction={({ key }) => {
          const job = jobs.find((j) => (j.id ?? j.name) === key)
          if (job?.url) openUrl(job.url)
        }}
      />
      <Text muted size="xs">
        Double-click a job to open its output in CircleCI.
      </Text>
    </Stack>
  )
}

export default function Panel() {
  const ctx = read(context)
  const body =
    ctx === null ? (
      <Skeleton shape="text" lines={3} label="Finding the project" />
    ) : !ctx.hasToken || read(editingToken) ? (
      <TokenSetup replacing={ctx.hasToken} />
    ) : !ctx.slug ? (
      <EmptyState icon="activity" title="No CircleCI project" description={ctx.error ?? 'Focus a workspace with a GitHub or Bitbucket remote.'} />
    ) : read(selected) !== null ? (
      <DetailView />
    ) : (
      <Stack gap="sm">
        <Switch
          label={ctx.branch ? `Only ${ctx.branch}` : 'Current branch only'}
          checked={read(branchOnly)}
          disabled={!ctx.branch}
          onChange={(v) => {
            set(branchOnly, v)
            void loadRuns()
            void loadHealth()
          }}
        />
        <Tabs label="View" value={read(tab)} onChange={(v) => set(tab, v)}>
          <Tab value="runs" label="Workflows" icon="play">
            <RunsTab />
          </Tab>
          <Tab value="health" label="Insights" icon="bar-chart-3">
            <HealthTab />
          </Tab>
        </Tabs>
      </Stack>
    )
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Stack gap="none">
          <Heading level={2}>CircleCI</Heading>
          {ctx?.slug ? (
            <Text muted size="xs" truncate>
              <Code>{ctx.slug}</Code>
              {ctx.branch ? ` @ ${ctx.branch}` : ''}
            </Text>
          ) : null}
        </Stack>
        <Row gap="xs">
          <IconButton icon="refresh" label="Refresh" tooltip="Refresh" variant="ghost" disabled={!ctx} onPress={refreshAll} />
          <IconButton
            icon="open-external"
            label="Open project in CircleCI"
            tooltip="Open project in CircleCI"
            variant="ghost"
            disabled={!ctx?.slug}
            onPress={() => ctx?.slug && openUrl(`https://app.circleci.com/pipelines/${ctx.slug.replace(/^gh\//, 'github/').replace(/^bb\//, 'bitbucket/')}`)}
          />
          <IconButton icon="settings" label="CircleCI token" tooltip={ctx?.user ? `Token: ${ctx.user}` : 'CircleCI token'} variant="ghost" disabled={!ctx?.hasToken} onPress={() => set(editingToken, true)} />
        </Row>
      </Row>
      {body}
    </Stack>
  )
}
