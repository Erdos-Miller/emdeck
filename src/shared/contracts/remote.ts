export interface SshTarget {
  backend: 'cmux' | 'tmux' | 'shell';
  host: string;
  port: number | null;
  session: string;
  binary: string;
  command: string;
}
export type SshProfile = { id: string; name: string; kind: 'ssh'; target: SshTarget };
export interface ComputeProfile {
  id: string;
  name: string;
  kind: 'compute';
  program: string;
  workspace: string;
}
export type RemoteProfile =
  | ComputeProfile
  | SshProfile
  | { id: string; name: string; kind: 'web'; provider: 'claude' | 'custom'; url: string };
export type TerminalView = 'panes' | 'workspaces' | 'server' | 'pool';
