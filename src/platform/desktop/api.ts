import type { PoolAttachment, PoolEvent } from '../../shared/contracts/pool';
import { Channel, invoke, isTauri } from '@tauri-apps/api/core';
import type {
  CommandArguments,
  CommandResult,
  DesktopCommand,
} from '../../shared/contracts/desktop';
import type {
  BranchRequest,
  CreateWorktree,
  TerminalEvent,
} from '../../shared/contracts/workspace';
import type { SshTarget } from '../../shared/contracts/remote';
import type { ConflictResolution } from '../../shared/contracts/gitConflicts';
import type { DiscardRequest } from '../../shared/contracts/gitDiscard';
import type { BlameRequest } from '../../shared/contracts/gitBlame';
import type { demoCall } from '../preview/demo';
export const native = isTauri();
// Held once loaded so a later call reaches the preview without awaiting the
// module registry again. A page being unloaded runs microtasks but not the task
// a dynamic import resolves on, so a best-effort write on the way out only
// survives while this stays synchronous after the first call.
let preview: { demoCall: typeof demoCall } | null = null;
export async function call<C extends DesktopCommand>(
  command: C,
  ...parameters: C extends 'startup_project' | 'codex_account_usage'
    ? [args?: CommandArguments<C>]
    : [args: CommandArguments<C>]
): Promise<CommandResult<C>> {
  const args = parameters[0] ?? {};
  if (native) return invoke<CommandResult<C>>(command, args);
  preview ??= await import('../preview/demo');
  return preview.demoCall<CommandResult<C>>(command, args);
}
export const api = {
  open: (path: string) => call('open_project', { path }),
  openWindow: (path: string) => call('open_project_window', { path }),
  focusProject: (path: string) => call('focus_project_window', { path }),
  startupProject: () => call('startup_project'),
  readProjectConfig: (root: string) => call('read_project_config', { root }),
  writeProjectConfig: (root: string, content: string) =>
    call('write_project_config', { root, content }),
  list: (root: string, path = '') => call('read_directory', { root, path }),
  read: (root: string, path: string) => call('read_file', { root, path }),
  find: (root: string, name: string) => call('find_file', { root, name }),
  save: (root: string, path: string, content: string, revision: string) =>
    call('save_file', { root, path, content, revision }),
  git: (root: string) => call('git_snapshot', { root }),
  blame: (root: string, request: BlameRequest) => call('git_blame', { root, request }),
  previewDiscard: (root: string, paths: string[]) => call('git_discard_preview', { root, paths }),
  discard: (root: string, request: DiscardRequest) => call('git_discard_apply', { root, request }),
  conflict: (root: string, path: string) => call('git_conflict', { root, path }),
  resolveConflict: (root: string, request: ConflictResolution) =>
    call('git_resolve_conflict', { root, request }),
  gitAction: (root: string, action: string, value: string, original: string | null = null) =>
    call('git_action', { root, action, value, original }),
  branchAction: (root: string, request: BranchRequest) =>
    call('git_branch_action', { root, request }),
  compare: (root: string, base: string, head: string, working: boolean) =>
    call('git_compare', { root, base, head, working }),
  diff: (root: string, path: string, staged: boolean) => call('git_diff', { root, path, staged }),
  worktrees: (root: string) => call('git_worktrees', { root }),
  createWorktree: (root: string, request: CreateWorktree) =>
    call('git_worktree_create', { root, request }),
  removeWorktree: (root: string, path: string) => call('git_worktree_remove', { root, path }),
  shelves: (root: string) => call('shelf_list', { root }),
  createShelf: (root: string, name: string, paths: string[]) =>
    call('shelf_create', { root, name, paths }),
  applyShelf: (root: string, id: string, force: boolean) =>
    call('shelf_apply', { root, id, force }),
  deleteShelf: (root: string, id: string) => call('shelf_delete', { root, id }),
};
export async function spawnTerminal(
  root: string,
  cwd: string,
  shell: string,
  command: string,
  cols: number,
  rows: number,
  onEvent: (event: TerminalEvent) => void,
  enhancedUsage = false,
  remote?: SshTarget,
  resume?: string,
  pool?: PoolAttachment
) {
  const channel = new Channel<TerminalEvent>();
  channel.onmessage = onEvent;
  if (pool) return call('pool_attach', { root, ...pool, cols, rows, onEvent: channel });
  if (remote)
    return call('terminal_connect_remote', { root, target: remote, cols, rows, onEvent: channel });
  return call('terminal_spawn', {
    root,
    cwd,
    shell,
    command,
    cols,
    rows,
    onEvent: channel,
    enhancedUsage,
    resume: resume ?? null,
  });
}

export function watchPool(
  id: string,
  target: { workspace: string; program: string; connection: string },
  receive: (event: PoolEvent) => void
) {
  const onFrame = new Channel<PoolEvent>();
  onFrame.onmessage = receive;
  return call('pool_watch', { id, ...target, onFrame });
}
