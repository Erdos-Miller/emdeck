import { describe, expect, it } from 'vitest';
import { poolRows, updateInventory } from '../../src/features/agents/services/pool';
import type { PoolFrame, PoolRun } from '../../src/shared/contracts/pool';
const run = (id: string, parentSession: string | null = null): PoolRun => ({
  id,
  parentSession,
  workspace: 'demo',
  repo: 'example/app',
  step: 'running',
  agent: 'waiting',
  agentName: null,
  task: id,
  harness: 'codex',
  status: null,
  base: null,
  pushed: null,
  branch: null,
  outcome: null,
  hasReport: false,
  requestedAt: 1,
  attachAccess: { drive: false, watch: true, shell: false },
});
const snapshot: Extract<PoolFrame, { type: 'snapshot' }> = {
  v: 1,
  seq: 0,
  type: 'snapshot',
  complete: true,
  generation: 'a',
  viewer: { person: 'owner', workspace: 'demo' },
  capabilities: { idempotencyKey: true, fromRevision: true },
  agents: [
    {
      name: 'lead',
      state: 'parked',
      repo: 'example/app',
      workspace: 'demo',
      currentSession: null,
      pendingMessages: 0,
      unackedAlerts: 0,
      harness: 'claude',
    },
  ],
  sessions: [
    { ...run('root'), step: 'ended', agentName: 'lead' },
    { ...run('bridge', 'root'), step: 'ended' },
    run('worker', 'bridge'),
    run('sub', 'worker'),
  ],
};
const first = () => updateInventory(null, snapshot, 'demo');
describe('Pool inventory', () => {
  it('links workers through historical sessions without reviving the owner', () => {
    const rows = poolRows(first());
    expect(rows.slice(0, 3).map(r => [r.title, r.depth, r.state])).toEqual([
      ['lead', 0, 'parked'],
      ['worker', 1, 'waiting'],
      ['sub', 2, 'waiting'],
    ]);
    expect(rows[0].run).toBeUndefined();
    expect(rows[1].attention).toBe(true);
  });
  it('keeps orphans visible and tolerates cyclic links', () => {
    const changed = updateInventory(
      null,
      { ...snapshot, sessions: [run('one', 'two'), run('two', 'one'), run('solo', 'gone')] },
      'demo'
    );
    expect(
      poolRows(changed)
        .map(r => r.title)
        .sort()
    ).toEqual(['lead', 'one', 'solo', 'two']);
  });
  it('retains partial results only within the same viewer and clears an authoritative deletion', () => {
    const partial = { ...snapshot, generation: 'b', complete: false, sessions: [] };
    const second = updateInventory(first(), partial, 'demo');
    expect(second.stale.has('s/worker')).toBe(true);
    expect(second.complete).toBe(false);
    expect(
      updateInventory(second, { ...partial, generation: 'c', complete: true }, 'demo').sessions.size
    ).toBe(0);
    expect(
      updateInventory(
        second,
        { ...partial, viewer: { person: 'other', workspace: 'demo' } },
        'demo'
      ).sessions.size
    ).toBe(0);
  });
  it('rejects sequence gaps and out-of-scope events', () => {
    const delta = {
      v: 1,
      generation: 'a',
      seq: 1,
      type: 'session.upsert',
      session: run('new'),
    } as const;
    expect(updateInventory(first(), delta, 'demo').sessions.has('new')).toBe(true);
    expect(() => updateInventory(first(), { ...delta, seq: 3 }, 'demo')).toThrow();
    expect(() =>
      updateInventory(first(), { ...delta, session: { ...run('new'), workspace: 'other' } }, 'demo')
    ).toThrow();
    expect(() =>
      updateInventory(
        first(),
        { ...delta, type: 'error', message: 'signed out', fatal: true },
        'demo'
      )
    ).toThrow('signed out');
  });
});
