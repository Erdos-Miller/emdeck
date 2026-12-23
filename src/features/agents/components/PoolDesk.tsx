import {
  Bot,
  CircleAlert,
  ChevronRight,
  Monitor,
  Plus,
  Search,
  SquareTerminal,
  Trees,
  Unplug,
} from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import type { ComputeProfile } from '../../../shared/contracts/remote';
import type { Settings } from '../../../shared/contracts/workspace';
import type { PoolAttachment, PoolMode } from '../../../shared/contracts/pool';

import { usePool } from '../hooks/usePool';
import { poolRows } from '../services/pool';
import type { PoolRow, Inventory } from '../services/pool';
import { PoolDetails, PoolLaunchForm } from './PoolActions';
const TerminalPane = lazy(() => import('./TerminalPane'));
const noop = () => {};
interface Connected {
  active: boolean;
  root: string;
  branch?: string;
  settings: Settings;
  onError: (e: unknown) => void;
  profile: ComputeProfile;
  disconnect: () => void;
}
export default function PoolDesk(props: Connected) {
  const { inventory, failure, reconnect } = usePool(props.profile);
  return (
    <div className='pool' style={{ display: props.active ? 'flex' : 'none' }}>
      {inventory ? (
        <PoolWorkspace
          key={inventory.person}
          {...props}
          inventory={inventory}
          reconnect={failure ? reconnect : undefined}
        />
      ) : (
        <div className='pool-intro'>
          <strong>
            {props.profile.name} / {props.profile.workspace}
          </strong>
          <p role={failure ? 'alert' : 'status'}>{failure || 'Connecting…'}</p>
          {failure && <button onClick={reconnect}>Reconnect inventory</button>}
          <button onClick={props.disconnect}>{failure ? 'Dismiss' : 'Cancel'}</button>
        </div>
      )}
    </div>
  );
}
function PoolList({
  filtered,
  selection,
  staleKeys,
  onSelect,
  expanded,
  onToggle,
}: {
  filtered: PoolRow[];
  selection: string;
  staleKeys: Set<string>;
  onSelect: (row: PoolRow) => void;
  expanded: boolean;
  onToggle: () => void;
}) {
  const live: PoolRow[] = [];
  const recent: PoolRow[] = [];
  for (const row of filtered) {
    if (!row.agent && row.run?.step === 'ended') recent.push(row);
    else live.push(row);
  }
  const renderRow = (row: PoolRow) => {
    const handleSelect = () => onSelect(row);
    const Icon = row.agent ? Bot : SquareTerminal;
    return (
      <button
        key={row.key}
        className='pool-row'
        style={{ paddingLeft: 10 + Math.min(5, row.depth) * 13 }}
        onClick={handleSelect}
        title={row.title + ' · ' + row.repo}
        aria-pressed={selection === row.key}
      >
        <Icon size={14} />
        <span>{row.title}</span>
        <small data-status={row.state}>{staleKeys.has(row.key) ? 'stale' : row.state}</small>
      </button>
    );
  };
  return (
    <div className='pool-list'>
      {live.length > 0 && (
        <section>
          <h4>Agents &amp; tasks · {live.length}</h4>
          {live.map(renderRow)}
        </section>
      )}
      {recent.length > 0 && (
        <section>
          <button className='pool-history' aria-expanded={expanded} onClick={onToggle}>
            <ChevronRight size={13} /> Recent · {recent.length}
          </button>
          {expanded && recent.map(renderRow)}
        </section>
      )}
      {!filtered.length && <p>No matching agents or tasks.</p>}
    </div>
  );
}

function PoolOverview({
  inv,
  selection,
  onNew,
}: {
  inv: Inventory;
  selection: string;
  onNew: () => void;
}) {
  return (
    <div className='pool-intro'>
      <Monitor size={22} />
      <strong>
        {selection
          ? 'Session not yet listed'
          : inv.agents.size +
            ' durable agents · ' +
            Array.from(inv.sessions.values()).filter(r => r.step === 'running').length +
            ' running sessions'}
      </strong>
      <p>
        {selection
          ? selection.slice(2)
          : 'Select a live session to watch it read-only. Expand Recent to review finished tasks.'}
      </p>
      <button onClick={onNew} disabled={!inv.complete || !inv.canLaunch}>
        New session
      </button>
    </div>
  );
}
function filterRows(rows: PoolRow[], attention: boolean, query: string) {
  return rows.filter(
    r =>
      (!attention || r.attention) &&
      [r.title, r.repo, r.agent?.name, r.run?.id, r.run?.branch]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase().trim())
  );
}

function PoolWorkspace({
  inventory: inv,
  reconnect,
  root,
  branch,
  settings,
  onError,
  profile,
  disconnect,
}: Connected & { inventory: Inventory; reconnect?: () => void }) {
  const [query, setQuery] = useState('');
  const [attention, setAttention] = useState(false);
  const [selection, setSelection] = useState('');
  const [launch, setLaunch] = useState(false);
  const [request, setRequest] = useState<'pending' | 'failed' | null>(null);
  const [attached, setAttached] = useState<PoolAttachment | null>(null);
  const [full, setFull] = useState(false);
  const [restart, setRestart] = useState(0);
  const rows = poolRows(inv);
  const count = rows.filter(r => r.attention).length;
  const filtered = filterRows(rows, attention, query);
  const selected = rows.find(r => r.key === selection);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [matchesOpen, setMatchesOpen] = useState(true);
  const filtering = attention || Boolean(query.trim());
  const handleToggle = () => {
    if (filtering) setMatchesOpen(!matchesOpen);
    else setHistoryOpen(!historyOpen);
  };
  const handleQuery = (e: React.ChangeEvent<HTMLInputElement>) => {
    setQuery(e.target.value);
    setMatchesOpen(true);
  };
  const handleAttention = () => {
    setAttention(!attention);
    setMatchesOpen(true);
  };
  const attach = (row: PoolRow, mode: PoolMode) => {
    const { run, agent } = row;
    if (
      !inv.complete ||
      inv.stale.has(row.key) ||
      agent?.state === 'parked' ||
      run?.step !== 'running' ||
      !run.attachAccess[mode]
    )
      return;
    setAttached({ connection: profile.id, id: run.id, mode });
  };
  const handleSelect = (row: PoolRow) => {
    setSelection(row.key);
    setLaunch(false);
    setFull(false);
    if (row.run?.id !== attached?.id) attach(row, 'watch');
  };
  const handleNew = () => {
    setLaunch(true);
    setFull(false);
  };
  const handleCancel = () => {
    setLaunch(false);
    setRequest(null);
  };
  const handleCreated = (id: string) => {
    setSelection('s/' + id);
    setLaunch(false);
    setAttention(false);
    setQuery('');
  };
  const handleAttach = (mode: PoolMode) => {
    if (selected) attach(selected, mode);
  };
  const handleDetach = () => {
    setAttached(null);
    setFull(false);
  };
  const handleMax = () => setFull(!full);
  const handleRestart = () => setRestart(n => n + 1);
  const terminal = attached && inv.sessions.get(attached.id);
  // A complete snapshot or a delete can remove the run. Retire its attachment
  // so a later inventory update cannot restart a terminal without a click.
  if (attached && (!terminal || terminal.step === 'ended')) setAttached(null);
  const showTerminal = attached && !launch && selected?.run?.id === attached.id;
  const maximize = full && showTerminal;
  return (
    <>
      {!maximize && (
        <aside className='pool-sidebar'>
          <div className='pool-line pool-top'>
            <Trees size={16} />
            <strong title={inv.person}>
              {profile.name} / {profile.workspace}
            </strong>
            <button
              title='New pool session'
              aria-label='New pool session'
              disabled={!inv.complete || !inv.canLaunch}
              onClick={handleNew}
            >
              <Plus size={14} />
            </button>
            <button title='Disconnect pool' aria-label='Disconnect pool' onClick={disconnect}>
              <Unplug size={14} />
            </button>
          </div>
          <div className='pool-line pool-tools'>
            <Search size={13} />
            <input
              aria-label='Search pool'
              placeholder='Find agent or task'
              value={query}
              onChange={handleQuery}
            />
            <button
              title='Needs attention'
              aria-label='Needs attention'
              aria-pressed={attention}
              onClick={handleAttention}
            >
              <CircleAlert size={13} />
              {count}
            </button>
          </div>
          <PoolList
            filtered={filtered}
            expanded={filtering ? matchesOpen : historyOpen}
            onToggle={handleToggle}
            selection={launch ? '' : selection}
            staleKeys={inv.stale}
            onSelect={handleSelect}
          />
        </aside>
      )}
      <div className='pool-main'>
        {!inv.complete && (
          <div className='pool-warning' role='status'>
            {inv.issue || 'Partial inventory'} · Controls paused until the pool reconnects.
            {reconnect && <button onClick={reconnect}>Reconnect inventory</button>}
          </div>
        )}
        {attached && !showTerminal && (
          <div className='pool-line pool-dock'>
            <button onClick={handleDetach}>Detach {attached.id}</button>
          </div>
        )}
        {request && !launch && (
          <div className='pool-line pool-dock' role='status'>
            {request === 'pending'
              ? 'Starting a session…'
              : 'Launch reply unavailable. Check the inventory before retrying.'}
            <button onClick={handleNew}>Review launch</button>
          </div>
        )}
        {(launch || request) && (
          <PoolLaunchForm
            connection={profile.id}
            hidden={!launch}
            onRequest={setRequest}
            enabled={inv.complete && inv.canLaunch}
            repo={selected?.repo || ''}
            branch={selected?.run?.branch || (selected ? undefined : branch)}
            onCreated={handleCreated}
            onCancel={handleCancel}
          />
        )}
        {!launch &&
          (selected ? (
            <PoolDetails
              key={selected.key}
              connection={profile.id}
              root={root}
              row={selected}
              mode={showTerminal ? attached.mode : undefined}
              enabled={inv.complete}
              onAttach={handleAttach}
            />
          ) : (
            <PoolOverview selection={selection} inv={inv} onNew={handleNew} />
          ))}
        {attached && (
          <div style={{ display: showTerminal ? 'flex' : 'none' }} className='pool-terminal'>
            <Suspense fallback='Opening terminal…'>
              <TerminalPane
                key={attached.id + '/' + attached.mode}
                root={root}
                settings={settings}
                pane={{
                  id: 'pool/' + attached.id,
                  name: terminal?.task || attached.id,
                  pool: attached,
                  cwd: '',
                  shell: '',
                  color: 'var(--accent-ink)',
                  command: '',
                  restart,
                }}
                selected={Boolean(showTerminal)}
                maximized={Boolean(maximize)}
                enhancedUsage={false}
                focusRequest={showTerminal ? 1 : 0}
                onState={noop}
                onTitle={noop}
                onFocus={noop}
                onCommand={noop}
                onUsage={noop}
                onObservation={noop}
                onError={onError}
                onClose={handleDetach}
                onHide={handleDetach}
                onRename={noop}
                onMaximize={handleMax}
                onRestart={handleRestart}
              />
            </Suspense>
          </div>
        )}
      </div>
    </>
  );
}
