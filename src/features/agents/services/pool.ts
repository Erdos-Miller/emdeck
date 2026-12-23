import type { PoolAgent, PoolFrame, PoolRun } from '../../../shared/contracts/pool';

export interface Inventory {
  generation: string;
  seq: number;
  person: string;
  workspace: string;
  complete: boolean;
  canLaunch: boolean;
  agents: Map<string, PoolAgent>;
  sessions: Map<string, PoolRun>;
  stale: Set<string>;
  issue?: string;
}
export const updateInventory = (
  prev: Inventory | null,
  frame: PoolFrame,
  workspace: string
): Inventory => {
  if (frame.v !== 1) throw Error('Unsupported Pool stream version.');
  if (frame.type === 'error' && frame.fatal) throw Error(frame.message);
  if (frame.type === 'snapshot') {
    if (frame.viewer.workspace !== workspace || frame.seq !== 0 || !frame.generation)
      throw Error('Invalid Pool workspace snapshot.');
    const retain =
      !frame.complete && prev?.person === frame.viewer.person && prev.workspace === workspace;
    const agents = new Map(retain ? prev.agents : []),
      sessions = new Map(retain ? prev.sessions : []);
    const stale = new Set([
      ...Array.from(agents.keys(), key => 'a/' + key),
      ...Array.from(sessions.keys(), key => 's/' + key),
    ]);
    for (const a of frame.agents) {
      if (a.workspace !== workspace || !a.name) throw Error('Unexpected Pool agent.');
      agents.set(a.name, a);
      stale.delete('a/' + a.name);
    }
    for (const s of frame.sessions) {
      if (s.workspace !== workspace || !s.id || !s.attachAccess)
        throw Error('Unexpected Pool session.');
      sessions.set(s.id, s);
      stale.delete('s/' + s.id);
    }
    return {
      generation: frame.generation,
      seq: 0,
      person: frame.viewer.person,
      workspace,
      complete: frame.complete === true,
      agents,
      sessions,
      stale,
      canLaunch: frame.capabilities.idempotencyKey && frame.capabilities.fromRevision,
    };
  }
  if (!prev || frame.generation !== prev.generation || frame.seq !== prev.seq + 1)
    throw Error('Pool stream interrupted.');
  const next = { ...prev, seq: frame.seq };
  if (frame.type === 'heartbeat') return next;
  if (frame.type === 'error') return { ...next, complete: false, issue: frame.message };
  next.stale = new Set(prev.stale);
  switch (frame.type) {
    case 'agent.upsert':
      if (frame.agent.workspace !== workspace || !frame.agent.name)
        throw Error('Unexpected Pool agent.');
      next.agents = new Map(prev.agents).set(frame.agent.name, frame.agent);
      next.stale.delete('a/' + frame.agent.name);
      break;
    case 'session.upsert':
      if (frame.session.workspace !== workspace || !frame.session.id || !frame.session.attachAccess)
        throw Error('Unexpected Pool session.');
      next.sessions = new Map(prev.sessions).set(frame.session.id, frame.session);
      next.stale.delete('s/' + frame.session.id);
      break;
    case 'agent.delete':
      next.agents = new Map(prev.agents);
      next.agents.delete(frame.name);
      break;
    case 'session.delete':
      next.sessions = new Map(prev.sessions);
      next.sessions.delete(frame.id);
      break;
    default:
      throw Error('Unknown Pool event.');
  }
  return next;
};
export interface PoolRow {
  key: string;
  title: string;
  repo: string;
  state: string;
  depth: number;
  attention: boolean;
  agent?: PoolAgent;
  run?: PoolRun;
}
export const poolRows = (inv: Inventory): PoolRow[] => {
  const rows: PoolRow[] = [],
    seen = new Set<string>();
  const children = new Map<string, PoolAgent[]>(),
    workers = new Map<string, PoolRun[]>();
  const current = new Map<string, string>();
  const agents = Array.from(inv.agents.values());
  for (const a of agents) {
    if (a.currentSession) current.set(a.currentSession, a.name);
    if (a.parentAgent) children.set(a.parentAgent, [...(children.get(a.parentAgent) ?? []), a]);
  }
  const runs = Array.from(inv.sessions.values()).sort((a, b) => b.requestedAt - a.requestedAt);
  // A parked parent's previous session can be the only link to the worker.
  for (const s of runs) {
    if (s.step === 'ended' || current.has(s.id)) continue;
    const parent = s.parentSession && inv.sessions.get(s.parentSession);
    const owner = s.agentName ?? current.get(s.id);
    const key = parent ? 's/' + parent.id : owner ? 'a/' + owner : '';
    workers.set(key, [...(workers.get(key) ?? []), s]);
  }
  const visitRun = (s: PoolRun, depth: number) => {
    const key = 's/' + s.id;
    if (seen.has(key)) return;
    seen.add(key);
    if (s.step !== 'ended')
      rows.push({
        key,
        title: s.task || s.id,
        repo: s.repo,
        state: s.step === 'running' ? s.agent || s.step : s.step,
        depth,
        attention: s.agent === 'waiting',
        run: s,
      });
    for (const child of workers.get(key) ?? []) visitRun(child, depth + Number(s.step !== 'ended'));
  };
  // Pass children through historical sessions without presenting those sessions as live.
  for (const s of runs) {
    if (s.step !== 'ended' || !workers.has('s/' + s.id)) continue;
    let ancestor: PoolRun | undefined = s;
    const path = new Set<string>();
    while (ancestor && !path.has(ancestor.id)) {
      path.add(ancestor.id);
      const owner = ancestor.agentName ?? current.get(ancestor.id);
      if (owner) {
        workers.set('a/' + owner, [...(workers.get('a/' + owner) ?? []), s]);
        break;
      }
      ancestor = ancestor.parentSession ? inv.sessions.get(ancestor.parentSession) : undefined;
    }
  }
  const visitAgent = (a: PoolAgent, depth: number) => {
    const key = 'a/' + a.name;
    if (seen.has(key)) return;
    seen.add(key);
    const run = a.currentSession ? inv.sessions.get(a.currentSession) : undefined;
    rows.push({
      key,
      title: a.label || a.name,
      repo: a.repo,
      state: a.state === 'awake' ? run?.agent || a.state : a.state,
      depth,
      attention: a.unackedAlerts > 0 || run?.agent === 'waiting',
      agent: a,
      run,
    });
    for (const sub of children.get(a.name) ?? []) visitAgent(sub, depth + 1);
    for (const child of workers.get(key) ?? []) visitRun(child, depth + 1);
    if (run) for (const child of workers.get('s/' + run.id) ?? []) visitRun(child, depth + 1);
  };
  for (const a of agents) if (!a.parentAgent || !inv.agents.has(a.parentAgent)) visitAgent(a, 0);
  for (const a of agents) visitAgent(a, 0);
  for (const s of workers.get('') ?? []) visitRun(s, 0);
  for (const s of runs) if (s.step !== 'ended' && !current.has(s.id)) visitRun(s, 0);
  for (const s of runs)
    if (s.step === 'ended')
      rows.push({
        key: 's/' + s.id,
        title: s.task || s.id,
        state: s.outcome?.kind || s.step,
        repo: s.repo,
        depth: 0,
        attention: s.outcome?.kind === 'failed',
        run: s,
      });
  return rows;
};
