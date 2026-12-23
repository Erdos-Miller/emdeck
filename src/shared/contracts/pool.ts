export type PoolMode = 'watch' | 'drive' | 'shell';
export interface PoolAttachment {
  connection: string;
  id: string;
  mode: PoolMode;
}
export interface PoolAgent {
  workspace: string;
  name: string;
  label?: string | null;
  state: string;
  repo: string;
  harness: string;
  currentSession: string | null;
  parentAgent?: string | null;
  unackedAlerts: number;
  pendingMessages: number;
}
export interface PoolRun {
  workspace: string;
  id: string;
  task: string;
  repo: string;
  step: string;
  agent: string | null;
  status: string | null;
  agentName: string | null;
  parentSession: string | null;
  branch: string | null;
  base: string | null;
  pushed: string | null;
  hasReport: boolean;
  harness: string | null;
  outcome: { kind?: string } | null;
  requestedAt: number;
  attachAccess: Record<PoolMode, boolean> & { reason?: string | null };
}
export type PoolFrame = { v: 1; generation: string; seq: number } & (
  | {
      type: 'snapshot';
      viewer: { workspace: string; person: string };
      complete: boolean;
      agents: PoolAgent[];
      sessions: PoolRun[];
      capabilities: { idempotencyKey: boolean; fromRevision: boolean };
    }
  | { type: 'agent.upsert'; agent: PoolAgent }
  | { type: 'agent.delete'; name: string }
  | { type: 'session.upsert'; session: PoolRun }
  | { type: 'session.delete'; id: string }
  | { type: 'heartbeat' }
  | { type: 'error'; fatal: boolean; message: string }
);
export type PoolEvent = PoolFrame | { type: 'closed'; message: string };
export type PoolLaunch = {
  kind: 'launch';
  interactive: boolean;
  repo: string;
  revision: string;
  harness: string;
  prompt: string;
  key: string;
};
export type PoolAction =
  | PoolLaunch
  | { kind: 'message'; agent: boolean; id: string; text: string }
  | { kind: 'wake' | 'park' | 'stop' | 'report'; id: string };
