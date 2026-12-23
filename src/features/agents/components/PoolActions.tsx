import { Ellipsis, Eye, Keyboard, MessageSquare, SquareTerminal } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { PoolAction, PoolLaunch, PoolMode } from '../../../shared/contracts/pool';
import { call } from '../../../platform/desktop/api';
import type { PoolRow } from '../services/pool';

type LaunchProps = {
  hidden: boolean;
  onRequest: (state: 'pending' | 'failed' | null) => void;
  connection: string;
  repo: string;
  branch?: string;
  enabled: boolean;
  onCreated: (id: string) => void;
  onCancel: () => void;
};
export function PoolLaunchForm({
  hidden,
  onRequest,
  connection,
  repo,
  branch,
  enabled,
  onCreated,
  onCancel,
}: LaunchProps) {
  const [draft, setDraft] = useState<PoolLaunch>(() => ({
    kind: 'launch',
    interactive: false,
    repo,
    revision: branch || 'main',
    harness: '',
    prompt: '',
    key: crypto.randomUUID(),
  }));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const change = (patch: Partial<PoolLaunch>) => {
    onRequest(null);
    setDraft({ ...draft, ...patch, key: crypto.randomUUID() });
    setFailure('');
  };
  const handleKind = (e: React.ChangeEvent<HTMLSelectElement>) =>
    change({ interactive: e.target.value === 'interactive' });
  const handleRepo = (e: React.ChangeEvent<HTMLInputElement>) => change({ repo: e.target.value });
  const handleRevision = (e: React.ChangeEvent<HTMLInputElement>) =>
    change({ revision: e.target.value });
  const handleHarness = (e: React.ChangeEvent<HTMLInputElement>) =>
    change({ harness: e.target.value });
  const handlePrompt = (e: React.ChangeEvent<HTMLTextAreaElement>) =>
    change({ prompt: e.target.value });
  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!enabled || busy) return;
    const form = e.currentTarget;
    onRequest('pending');
    setBusy(true);
    try {
      const reply = await call('pool_action', { connection, action: draft });
      if (!reply.id) throw Error('No session ID received. Check inventory before retrying.');
      // The user can select another worker while the client starts the machine.
      onRequest(null);
      if (form.isConnected && !form.hidden) onCreated(reply.id);
    } catch (error) {
      onRequest('failed');
      setFailure(String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form hidden={hidden} className='pool-details' onSubmit={handleSubmit}>
      <div className='pool-line'>
        <strong>New pool session</strong>
        <button type='button' disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
      <fieldset disabled={busy || !enabled}>
        <div className='pool-fields'>
          <label>
            Session
            <select value={draft.interactive ? 'interactive' : 'task'} onChange={handleKind}>
              <option value='task'>Task</option>
              <option value='interactive'>Interactive</option>
            </select>
          </label>
          <label>
            Agent
            <input value={draft.harness} onChange={handleHarness} placeholder='Client default' />
          </label>
          <label>
            Repository
            <input
              required
              placeholder='owner/repository'
              value={draft.repo}
              onChange={handleRepo}
            />
          </label>
          <label>
            Remote branch or commit
            <input required value={draft.revision} onChange={handleRevision} />
          </label>
        </div>
        <label>
          Instructions
          <textarea
            rows={3}
            required={!draft.interactive}
            placeholder={
              draft.interactive ? 'Optional starting prompt' : 'What should the agent do?'
            }
            value={draft.prompt}
            onChange={handlePrompt}
          />
        </label>
        <p>
          The repository determines the launch workspace. Starting a machine can incur charges.
          Local edits stay on this computer.
        </p>
        {failure && <p role='alert'>{failure} Retry unchanged to reuse this request.</p>}
        <button className='pool-primary' type='submit'>
          {busy
            ? 'Starting…'
            : failure
              ? 'Retry launch'
              : draft.interactive
                ? 'Start interactive session'
                : 'Start task'}
        </button>
      </fieldset>
    </form>
  );
}

interface DetailProps {
  mode?: PoolMode;
  connection: string;
  row: PoolRow;
  root: string;
  enabled: boolean;
  onAttach: (mode: PoolMode) => void;
}
function PoolSummary({ row }: Pick<DetailProps, 'row'>) {
  const { run, agent } = row;
  return (
    <>
      {' '}
      <div className='pool-line'>
        <strong>{row.title}</strong>
        <span>
          {row.state} · {run?.harness || agent?.harness || 'Remote'}
        </span>
      </div>
      <p>
        {row.repo} {run?.branch && ' / ' + run.branch}
      </p>
      {agent && (
        <p>
          {agent.name} · {agent.pendingMessages} queued · {agent.unackedAlerts} alerts
        </p>
      )}
      {run && <p className='pool-id'>{run.id}</p>}
      {run?.status && <p>{run.status}</p>}
      {run?.pushed && <p className='pool-id'>Last push · {run.pushed}</p>}
    </>
  );
}

const modes: PoolMode[] = ['watch', 'drive', 'shell'];
function PoolAttachButtons({
  run,
  mode: active,
  onAttach,
}: Pick<DetailProps, 'onAttach' | 'mode'> & { run: NonNullable<PoolRow['run']> }) {
  return (
    <>
      {' '}
      {modes.map(mode => {
        const handleAttach = () => onAttach(mode);
        const Icon = mode === 'drive' ? Keyboard : mode === 'shell' ? SquareTerminal : Eye;
        return mode !== active && run.attachAccess[mode] ? (
          <button
            key={mode}
            className={mode === 'watch' ? 'pool-primary' : ''}
            onClick={handleAttach}
          >
            <Icon size={13} />
            {mode === 'drive' ? 'Take control' : mode === 'shell' ? 'Shell' : 'Watch'}
          </button>
        ) : null;
      })}
      {!active && run.attachAccess.reason && (
        <span>{run.attachAccess.reason.replaceAll('_', ' ')}</span>
      )}
    </>
  );
}

function usePoolCommand({ connection, row, root, enabled }: DetailProps) {
  const { run, agent } = row;
  const [message, setMessage] = useState('');
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const id = agent?.name || run?.id || '';
  const execute = async (action: PoolAction | 'diff') => {
    if (!enabled || busy) return;
    setBusy(true);
    setResult('');
    setError('');
    try {
      if (action === 'diff') {
        if (run?.base && run.pushed)
          setResult(
            (await call('pool_diff', { root, base: run.base, pushed: run.pushed })) ||
              'No file changes.'
          );
      } else {
        const response = await call('pool_action', { connection, action });
        setResult(
          action.kind === 'report' ? response.report || 'No report available.' : 'Request accepted.'
        );
        if (action.kind === 'message')
          setMessage(current => (current.trim() === action.text ? '' : current));
      }
    } catch (e) {
      setError(
        (action === 'diff'
          ? 'Both commits must be available in the open project. Fetch the branch if needed. '
          : '') + String(e)
      );
    } finally {
      setBusy(false);
    }
  };
  return { message, setMessage, result, error, busy, id, execute };
}

function TaskReport({ connection, id }: { connection: string; id: string }) {
  const [report, setReport] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    void call('pool_action', { connection, action: { kind: 'report', id } }).then(
      response => {
        if (current) setReport(response.report || 'No report available.');
      },
      reason => {
        if (current) setError(String(reason));
      }
    );
    return () => {
      current = false;
    };
  }, [connection, id, attempt]);
  const handleRetry = () => {
    setError('');
    setAttempt(attempt + 1);
  };
  if (error)
    return (
      <p role='alert'>
        {error} <button onClick={handleRetry}>Retry report</button>
      </p>
    );
  return report ? <pre>{report}</pre> : <p role='status'>Loading report…</p>;
}

export function PoolDetails(props: DetailProps) {
  const command = usePoolCommand(props);
  const { run, agent } = props.row;
  // Drafts belong to the selected agent. Confirmations belong to this machine and state.
  return (
    <PoolControls key={[run?.id, run?.step, agent?.state].join('/')} {...props} command={command} />
  );
}

function PoolControls(props: DetailProps & { command: ReturnType<typeof usePoolCommand> }) {
  const { message, setMessage, result, error, busy, id, execute } = props.command;
  const [confirm, setConfirm] = useState<PoolAction | null>(null);
  const { row, enabled, onAttach, mode } = props;
  const [panel, setPanel] = useState<'message' | 'more' | null>(null);
  const handleMore = () => setPanel(panel === 'more' ? null : 'more');
  const handleCompose = () => setPanel(panel === 'message' ? null : 'message');
  const { run, agent } = row;
  const handleMessage = (e: React.ChangeEvent<HTMLTextAreaElement>) => setMessage(e.target.value);
  const handleSend = () => {
    const action: PoolAction = {
      kind: 'message',
      id,
      agent: Boolean(agent),
      text: message.trim(),
    };
    if (agent) setConfirm(action);
    else void execute(action);
  };
  const handleWake = () => setConfirm({ kind: 'wake', id });
  const handlePark = () => setConfirm({ kind: 'park', id });
  const handleStop = () => setConfirm({ kind: 'stop', id });
  const handleReport = () => run && void execute({ kind: 'report', id: run.id });
  const handleDiff = () => void execute('diff');
  const handleConfirm = () => {
    if (confirm) void execute(confirm);
    setConfirm(null);
  };
  const handleCancel = () => setConfirm(null);
  const running = run?.step === 'running' && agent?.state !== 'parked';
  const canMessage = agent || (running && run.attachAccess.drive);
  const canStop = !agent && running && run.attachAccess.drive;
  const showMore = mode || canStop || agent?.state === 'awake';
  const comparison = run?.base && run.pushed && (
    <button onClick={handleDiff}>Compare last push</button>
  );
  return (
    <div className={mode ? 'pool-details pool-toolbar' : 'pool-details'}>
      {!mode && <PoolSummary row={row} />}
      <fieldset disabled={!enabled || busy}>
        <div className='pool-line pool-commands'>
          {mode && (
            <span className='pool-activity' title={run?.status || row.repo}>
              {row.state} · {run?.harness || row.repo}
            </span>
          )}
          {running && <PoolAttachButtons run={run} mode={mode} onAttach={onAttach} />}
          {agent?.state === 'parked' && (
            <button className='pool-primary' onClick={handleWake}>
              Wake
            </button>
          )}
          {mode && canMessage && (
            <button onClick={handleCompose} aria-expanded={panel === 'message'}>
              <MessageSquare size={13} /> Message
            </button>
          )}
          {!mode && comparison}
          {showMore && (
            <button
              title='More actions'
              aria-label='More actions'
              aria-expanded={panel === 'more'}
              onClick={handleMore}
            >
              <Ellipsis size={15} />
            </button>
          )}
        </div>
        {panel === 'more' && !confirm && (
          <div className='pool-options'>
            {mode && <PoolSummary row={row} />}
            <div className='pool-line'>
              {mode && comparison}
              {running && run.hasReport && <button onClick={handleReport}>View report</button>}
              {agent?.state === 'awake' && <button onClick={handlePark}>Park</button>}
              {canStop && <button onClick={handleStop}>Stop task</button>}
            </div>
          </div>
        )}
        {confirm ? (
          <div className='pool-line pool-confirm'>
            <span>
              {confirm.kind === 'message'
                ? 'Send to ' + id + '? This can wake the agent.'
                : confirm.kind === 'wake'
                  ? 'Start a machine for ' + id + '?'
                  : confirm.kind === 'park'
                    ? 'Save and park ' + id + '?'
                    : 'Stop ' + id + ' remotely?'}
            </span>
            <button onClick={handleCancel}>Cancel</button>
            <button className='pool-primary' onClick={handleConfirm}>
              Confirm
            </button>
          </div>
        ) : (
          canMessage &&
          (!mode || panel === 'message') && (
            <div className='pool-line pool-message'>
              <textarea
                rows={2}
                aria-label='Agent message'
                value={message}
                onChange={handleMessage}
                placeholder={'Message ' + row.title}
              />
              <button disabled={!message.trim()} onClick={handleSend}>
                {agent?.state === 'parked' ? 'Wake & send' : 'Send'}
              </button>
            </div>
          )
        )}
      </fieldset>
      {busy && <p role='status'>Waiting for the client…</p>}
      {error && <p role='alert'>{error}</p>}
      {result && <pre>{result}</pre>}
      {enabled && run?.step === 'ended' && run.hasReport && (
        <TaskReport connection={props.connection} id={run.id} />
      )}
    </div>
  );
}
