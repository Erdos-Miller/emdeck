import { test, expect } from './fixtures/desktop';
import type { Page } from './fixtures/desktop';
const addPool = async (page: Page) => {
  await page.getByTitle('Remote connections', { exact: true }).click();
  await page.getByRole('button', { name: 'Add connection' }).click();
  await page.getByLabel('Connection type').selectOption('compute');
  await page.getByLabel('Connection name').fill('Build farm');
  await page.getByLabel('Local client').fill('team-client');
  await page.getByLabel('Workspace', { exact: true }).fill('demo');
  await page.getByRole('button', { name: 'Save connection' }).click();
};
const connect = async (page: Page, controls = false, watch = true) => {
  await addPool(page);
  await page.evaluate(
    ({ manage, watch }) => {
      const w = window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
        };
        __pool: unknown[];
        __gap?: () => void;
        __frame?: (frame: unknown) => void;
        __resume?: () => void;
      };
      const orig = w.__TAURI_INTERNALS__.invoke;
      w.__pool = [];
      w.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
        if (!cmd.startsWith('pool_')) return orig(cmd, args);
        w.__pool.push({ cmd, ...args, onFrame: null, onEvent: null });
        if (cmd === 'pool_watch') {
          const channel = args.onFrame as { onmessage: (frame: unknown) => void };
          w.__frame = frame => channel.onmessage(frame);
          if (w.__gap)
            await new Promise<void>(resolve => {
              w.__resume = resolve;
            });
          w.__gap = () =>
            channel.onmessage({ v: 1, type: 'heartbeat', seq: 3, generation: 'demo' });
          channel.onmessage({
            type: 'snapshot',
            v: 1,
            generation: 'demo',
            seq: 0,
            complete: true,
            viewer: { person: 'user', workspace: 'demo' },
            capabilities: { idempotencyKey: true, fromRevision: true },
            agents: [
              {
                workspace: 'demo',
                name: 'maintainer',
                state: manage ? 'awake' : 'parked',
                repo: 'team/app',
                currentSession: null,
                unackedAlerts: 0,
                pendingMessages: 0,
              },
            ],
            sessions: [
              {
                workspace: 'demo',
                id: 'a1',
                task: 'Previous run',
                repo: 'team/app',
                agentName: 'maintainer',
                step: 'ended',
                outcome: { kind: 'failed' },
                attachAccess: {},
                hasReport: true,
                base: 'a'.repeat(40),
                pushed: 'b'.repeat(40),
              },
              {
                workspace: 'demo',
                id: 's1',
                task: 'Review patch',
                repo: 'team/app',
                agentName: null,
                parentSession: 'a1',
                agent: 'waiting',
                step: 'running',
                attachAccess: { watch, drive: manage, shell: manage },
              },
            ],
          });
        }
        if (cmd === 'pool_attach') return 'pool-terminal';
        if (cmd === 'pool_diff') return '+new line';
        if (cmd === 'pool_action') {
          const action = args.action as { kind: string };
          if (action.kind === 'launch' && w.__pool.length === 2) throw 'Lost reply';
          return { id: 'new-session', report: 'Reviewed patch' };
        }
      };
    },
    { manage: controls, watch }
  );
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('Build farm / demo')).toBeVisible();
  expect((await events(page))[0]).toMatchObject({ program: 'team-client', workspace: 'demo' });
  await expect(page.locator('.terminal-view-select option:checked')).toHaveText('Build farm');
};
const events = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __pool: { cmd: string; action?: { key: string } }[] }).__pool
  );
test('browse a parked agent, watch and detach from the exact child', async ({ page }) => {
  await connect(page);
  await page.locator('.pool-row').filter({ hasText: 'maintainer' }).click();
  await expect(page.getByRole('button', { name: 'Wake', exact: true })).toBeVisible();
  expect((await events(page)).map(e => e.cmd)).toEqual(['pool_watch']);
  const worker = page.locator('.pool-row').filter({ hasText: 'Review patch' });
  await worker.click();
  await expect(page.locator('.pool .pane-state')).toHaveText('Watching');
  await worker.click();
  await expect(page.getByText('Take control')).toHaveCount(0);
  await expect.poll(async () => (await events(page)).length).toBe(2);
  await page.locator('.pool-terminal .xterm-helper-textarea').focus();
  await page.keyboard.type('input blocked');
  const writes = await page.evaluate(() =>
    (
      window as unknown as {
        __emdeckCalls: { command: string; args: { id?: string } }[];
      }
    ).__emdeckCalls.filter(c => c.command === 'terminal_write' && c.args.id === 'pool-terminal')
  );
  expect(writes).toHaveLength(0);
  await page.getByLabel('Terminal view').selectOption('panes');
  await page.getByLabel('Terminal view').selectOption('pool');
  await page.getByTitle('Disconnect Review patch').click();
  await page.getByRole('button', { name: 'Watch', exact: true }).click();
  await expect.poll(async () => (await events(page)).length).toBe(3);
  for (const e of (await events(page)).slice(1))
    expect(e).toMatchObject({ cmd: 'pool_attach', id: 's1', mode: 'watch' });
  await page.getByRole('button', { name: 'Disconnect pool' }).click();
  await expect.poll(async () => (await events(page)).at(-1)?.cmd).toBe('pool_disconnect');
});
test('reuses the launch key after a lost reply', async ({ page }) => {
  await connect(page);
  await page.getByRole('button', { name: 'New pool session' }).click();
  await page.locator('.pool').getByLabel('Repository').fill('team/app');
  await page.getByLabel('Instructions').fill('Audit the patch');
  await page.getByText('Start task', { exact: true }).click();
  await expect(page.getByText('Retry launch', { exact: true })).toBeVisible();
  await page.locator('.pool-row').filter({ hasText: 'maintainer' }).click();
  await page.getByRole('button', { name: 'Review launch' }).click();
  await expect(page.getByLabel('Instructions')).toHaveValue('Audit the patch');
  await page.getByText('Retry launch', { exact: true }).click();
  const calls = await events(page);
  expect(calls[1].action?.key).toBeTruthy();
  expect(calls[1].action).toEqual(calls[2].action);
});
test('asks before waking and shows the report and pushed diff', async ({ page }) => {
  await connect(page);
  await page.locator('.pool-row').filter({ hasText: 'maintainer' }).click();
  await page.getByRole('button', { name: 'Wake', exact: true }).click();
  await page.locator('.pool').getByText('Cancel').click();
  expect(await events(page)).toHaveLength(1);
  await page.getByRole('button', { name: /Recent/ }).click();
  await page.locator('.pool-row').filter({ hasText: 'Previous run' }).click();
  await expect(page.getByText('Reviewed patch')).toBeVisible();
  await page.getByText('Compare last push').click();
  await expect(page.getByText('+new line')).toBeVisible();
});

test('keeps the terminal attached while a fresh inventory replaces a broken stream', async ({
  page,
}) => {
  await connect(page);
  await page.locator('.pool-row').filter({ hasText: 'Review patch' }).click();
  const terminal = page.getByTitle('Disconnect Review patch');
  await expect(terminal).toBeVisible();
  await page.evaluate(() => (window as unknown as { __gap: () => void }).__gap());
  await expect(page.getByText(/Controls paused/)).toBeVisible();
  await expect(page.getByTitle('New pool session')).toBeDisabled();
  await expect(terminal).toBeVisible();
  await page.evaluate(() => (window as unknown as { __resume: () => void }).__resume());
  await expect(page.getByTitle('New pool session')).toBeEnabled();
  await expect(terminal).toBeVisible();
  expect((await events(page)).filter(e => e.cmd === 'pool_attach')).toHaveLength(1);
});

test('sends durable actions only after confirmation and targets the worker for stop', async ({
  page,
}) => {
  await connect(page, true);
  const panel = page.locator('.pool');
  const click = (name: string) => panel.getByRole('button', { name, exact: true }).click();
  await panel.locator('.pool-row').filter({ hasText: 'maintainer' }).click();
  await panel.getByLabel('Agent message').fill('Check progress');
  await click('Send');
  expect(await events(page)).toHaveLength(1);
  await click('Confirm');
  await click('More actions');
  await click('Park');
  expect((await events(page)).at(-1)?.action).toEqual({
    kind: 'message',
    agent: true,
    id: 'maintainer',
    text: 'Check progress',
  });
  await click('Confirm');
  await panel.locator('.pool-row').filter({ hasText: 'Review patch' }).click();
  await expect(panel.locator('.pane-state')).toHaveText('Watching');
  await expect(panel.getByText('Stop task')).toHaveCount(0);
  await click('More actions');
  await click('Stop task');
  expect((await events(page)).filter(e => e.action).at(-1)?.action).toEqual({
    kind: 'park',
    id: 'maintainer',
  });
  await click('Confirm');
  expect((await events(page)).at(-1)?.action).toEqual({ kind: 'stop', id: 's1' });
  await click('New pool session');
  await panel.getByRole('combobox', { name: 'Session', exact: true }).selectOption('interactive');
  await panel.getByLabel('Remote branch or commit').fill('feature/tools');
  await click('Start interactive session');
  expect((await events(page)).at(-1)?.action).toMatchObject({
    kind: 'launch',
    interactive: true,
    repo: 'team/app',
    revision: 'feature/tools',
  });
});

test('only saved connections appear and never connect on startup', async ({ page }) => {
  const option = page.locator('option[value="pool"]');
  await expect(option).toHaveCount(0);
  await addPool(page);
  await expect(page.getByText('team-client · demo')).toBeVisible();
  await page.reload();
  await expect(page.locator('.project-switch')).toContainText('first');
  await expect(option).toHaveCount(0);
  await page.getByTitle('Remote connections', { exact: true }).click();
  await expect(page.getByText('Build farm')).toBeVisible();
  await page.getByTitle('Edit Build farm').click();
  await expect(page.getByLabel('Local client')).toHaveValue('team-client');
  await page.getByLabel('Local client').fill('bad --arg');
  await page.getByRole('button', { name: 'Save connection' }).click();
  await expect(page.getByRole('alert')).toContainText('executable name');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByTitle('Remove Build farm').click();
  await expect(page.getByText('Build farm')).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      (window as unknown as { __emdeckCalls: { command: string }[] }).__emdeckCalls.filter(c =>
        c.command.startsWith('pool_')
      )
    )
  ).toEqual([]);
});
test('disconnecting the pool detaches locally and returns to Panes', async ({ page }) => {
  await connect(page);
  await page.locator('.pool-row').filter({ hasText: 'Review patch' }).click();
  await expect(page.getByTitle('Disconnect Review patch')).toBeVisible();
  await page.getByRole('button', { name: 'Disconnect pool' }).click();
  await expect(page.getByLabel('Terminal view')).toHaveValue('panes');
  await expect(page.locator('option[value="pool"]')).toHaveCount(0);
  await expect(page.locator('.pool')).toHaveCount(0);
  await expect
    .poll(async () => (await events(page)).map(e => e.cmd))
    .toEqual(['pool_watch', 'pool_attach', 'pool_disconnect']);
});

test('Recent starts closed, reveals search matches and remembers the manual choice', async ({
  page,
}) => {
  await connect(page);
  const recent = page.getByRole('button', { name: /Recent · 1/i });
  const past = page.locator('.pool-row').filter({ hasText: 'Previous run' });
  const search = page.getByLabel('Search pool');
  await expect(recent).toHaveAttribute('aria-expanded', 'false');
  await expect(past).toHaveCount(0);
  await search.fill('previous');
  await expect(past).toBeVisible();
  await recent.click();
  await expect(past).toHaveCount(0);
  await search.clear();
  await expect(past).toHaveCount(0);
  await recent.press('Enter');
  await expect(past).toBeVisible();
  await search.fill('Review patch');
  await expect(recent).toHaveCount(0);
  await search.clear();
  await expect(past).toBeVisible();
  expect(await events(page)).toHaveLength(1);
});
test('only explicit controls switch modes and messages target the worker', async ({ page }) => {
  await connect(page, true);
  const panel = page.locator('.pool');
  const click = (name: string) => panel.getByRole('button', { name, exact: true }).click();
  await panel.locator('.pool-row').filter({ hasText: 'Review patch' }).click();
  const status = panel.locator('.pane-state');
  await expect(status).toHaveText('Watching');
  await click('Take control');
  await expect(status).toHaveText('Controlling');
  await click('Shell');
  await expect(status).toHaveText('Shell');
  await click('Watch');
  await expect(status).toHaveText('Watching');
  await click('Message');
  await panel.getByLabel('Agent message').fill('Check tests');
  await click('Send');
  const calls = await events(page);
  expect(calls.at(-1)?.action).toEqual({
    kind: 'message',
    agent: false,
    id: 's1',
    text: 'Check tests',
  });
  expect(calls.filter(e => e.cmd === 'pool_attach')).toMatchObject(
    ['watch', 'drive', 'shell', 'watch'].map(mode => ({ mode, id: 's1' }))
  );
});

test('watch access is required for automatic attachment even with control permission', async ({
  page,
}) => {
  await connect(page, true, false);
  await page.locator('.pool-row').filter({ hasText: 'Review patch' }).click();
  await expect(page.locator('.pool').getByText('Take control')).toBeVisible();
  await expect(page.locator('.pool-terminal')).toHaveCount(0);
  expect(await events(page)).toHaveLength(1);
});
test('Needs attention reveals failed tasks without loading their reports', async ({ page }) => {
  await connect(page);
  const attention = page.getByRole('button', { name: 'Needs attention' });
  const past = page.locator('.pool-row').filter({ hasText: 'Previous run' });
  await attention.click();
  await expect(past).toBeVisible();
  await attention.click();
  await expect(past).toHaveCount(0);
  expect(await events(page)).toHaveLength(1);
});

test('a finished worker shows its report and expiry never starts a hidden terminal', async ({
  page,
}) => {
  await connect(page, true);
  await page.locator('.pool-row').filter({ hasText: 'Review patch' }).click();
  await expect(page.locator('.pool .pane-state')).toHaveText('Watching');
  const deliver = (frame: Record<string, unknown>) =>
    page.evaluate(
      data =>
        (window as unknown as { __frame: (frame: unknown) => void }).__frame({
          v: 1,
          generation: 'demo',
          ...data,
        }),
      frame
    );
  await deliver({
    seq: 1,
    type: 'session.upsert',
    session: {
      workspace: 'demo',
      id: 's1',
      task: 'Review patch',
      repo: 'team/app',
      step: 'ended',
      hasReport: true,
      attachAccess: {},
    },
  });
  await expect(page.getByText('Reviewed patch')).toBeVisible();
  await expect(page.locator('.pool-terminal')).toHaveCount(0);
  await deliver({ seq: 2, type: 'session.delete', id: 's1' });
  await expect(page.getByText('Session not yet listed')).toBeVisible();
  await expect(page.locator('.pool-terminal')).toHaveCount(0, { timeout: 1200 });
  expect((await events(page)).filter(e => e.cmd === 'pool_attach')).toHaveLength(1);
});

test('an open launch form follows refreshed client capabilities', async ({ page }) => {
  await connect(page);
  await page.getByRole('button', { name: 'New pool session' }).click();
  const start = page.getByRole('button', { name: 'Start task' });
  await expect(start).toBeEnabled();
  const capabilities = (supported: boolean) =>
    page.evaluate(
      enabled =>
        (window as unknown as { __frame: (frame: unknown) => void }).__frame({
          v: 1,
          type: 'snapshot',
          generation: 'next',
          seq: 0,
          complete: true,
          viewer: { person: 'user', workspace: 'demo' },
          capabilities: { idempotencyKey: enabled, fromRevision: true },
          agents: [],
          sessions: [],
        }),
      supported
    );
  await capabilities(false);
  await expect(start).toBeDisabled({ timeout: 1200 });
  await capabilities(true);
  await expect(start).toBeEnabled();
});

test('a late launch reply cannot replace the newly selected worker', async ({ page }) => {
  await connect(page);
  await page.evaluate(() => {
    const w = window as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
      };
      __resolveLaunch: () => void;
    };
    const original = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === 'pool_action')
        return new Promise(resolve => {
          w.__resolveLaunch = () => resolve({ id: 'late-launch' });
        });
      return original(cmd, args);
    };
  });
  await page.getByRole('button', { name: 'New pool session' }).click();
  await page.locator('.pool').getByLabel('Repository').fill('team/app');
  await page.getByLabel('Instructions').fill('Review');
  await page.getByRole('button', { name: 'Start task' }).click();
  await expect(page.locator('.pool').getByText('Starting…')).toBeVisible();
  await page.locator('.pool-row').filter({ hasText: 'Review patch' }).click();
  await expect(page.locator('.pool .pane-state')).toHaveText('Watching');
  await page.evaluate(() =>
    (window as unknown as { __resolveLaunch: () => void }).__resolveLaunch()
  );
  await page.getByRole('button', { name: 'Needs attention' }).click();
  await expect(page.locator('.pool .pane-state')).toBeVisible({ timeout: 1200 });
});

test('replacing the project disconnects the pool and never starts another watcher', async ({
  page,
}) => {
  await connect(page);
  await page.getByTitle('Projects', { exact: true }).click();
  await page.getByRole('menuitem', { name: 'Replace project in this window…' }).click();
  const switchButton = page.getByRole('button', { name: 'Switch workspace', exact: true });
  if (await switchButton.isVisible()) await switchButton.click();
  await expect(page.locator('.project-switch')).toContainText('second', { timeout: 2000 });
  await expect(page.locator('option[value="pool"]')).toHaveCount(0, { timeout: 1200 });
  await expect
    .poll(async () => (await events(page)).map(e => e.cmd))
    .toEqual(['pool_watch', 'pool_disconnect']);
});

test('reconnecting inventory preserves the active terminal and disables stale commands', async ({
  page,
}) => {
  await connect(page, true);
  await page.locator('.pool-row').filter({ hasText: 'Review patch' }).click();
  const status = page.locator('.pool .pane-state');
  await expect(status).toHaveText('Watching');
  await page.getByRole('button', { name: 'Take control' }).click();
  await expect(status).toHaveText('Controlling');
  await page.evaluate(() =>
    (window as unknown as { __frame: (event: unknown) => void }).__frame({
      type: 'closed',
      message: 'Client stopped',
    })
  );
  await expect(page.getByText(/Client stopped/)).toBeVisible();
  await expect(status).toBeVisible({ timeout: 1000 });
  const shell = page.locator('.pool').getByRole('button', { name: 'Shell' });
  await expect(shell).toBeDisabled();
  await page.getByRole('button', { name: 'Reconnect inventory' }).click();
  await page.evaluate(() => (window as unknown as { __resume: () => void }).__resume());
  await expect(shell).toBeEnabled();
  await expect(status).toHaveText('Controlling');
  expect((await events(page)).map(e => e.cmd)).toEqual([
    'pool_watch',
    'pool_attach',
    'pool_attach',
    'pool_disconnect',
    'pool_watch',
  ]);
});

test('parking an agent retains its message draft and invalidates confirmation', async ({
  page,
}) => {
  await connect(page, true);
  await page.locator('.pool-row').filter({ hasText: 'maintainer' }).click();
  const message = page.getByLabel('Agent message');
  await message.fill('Keep this draft');
  await page.locator('.pool').getByRole('button', { name: 'Send' }).click();
  await page.evaluate(() =>
    (window as unknown as { __frame: (event: unknown) => void }).__frame({
      type: 'agent.upsert',
      v: 1,
      generation: 'demo',
      seq: 1,
      agent: {
        name: 'maintainer',
        state: 'parked',
        workspace: 'demo',
        currentSession: null,
        repo: 'team/app',
        pendingMessages: 0,
        unackedAlerts: 0,
      },
    })
  );
  await expect(page.locator('.pool-confirm')).toHaveCount(0);
  await expect(message).toHaveValue('Keep this draft', { timeout: 1000 });
});

test('a healthy stream resets the limit on consecutive recovery attempts', async ({ page }) => {
  await connect(page);
  const start = page.getByTitle('New pool session');
  for (let cycle = 0; cycle < 3; cycle++) {
    await page.evaluate(() => (window as unknown as { __gap: () => void }).__gap());
    await expect(start).toBeDisabled();
    await page.evaluate(() => (window as unknown as { __resume: () => void }).__resume());
    await expect(start).toBeEnabled();
    await page.evaluate(() =>
      (window as unknown as { __frame: (event: unknown) => void }).__frame({
        v: 1,
        type: 'heartbeat',
        generation: 'demo',
        seq: 1,
      })
    );
  }
  expect((await events(page)).filter(e => e.cmd === 'pool_watch')).toHaveLength(4);
});

test('a partial first snapshot on manual reconnect keeps the last running worker', async ({
  page,
}) => {
  await connect(page);
  await page.locator('.pool-row').filter({ hasText: 'Review patch' }).click();
  const status = page.locator('.pool .pane-state');
  await expect(status).toHaveText('Watching');
  await page.evaluate(() =>
    (window as unknown as { __frame: (event: unknown) => void }).__frame({
      type: 'closed',
      message: 'Offline',
    })
  );
  await page.getByRole('button', { name: 'Reconnect inventory' }).click();
  await page.evaluate(() =>
    (window as unknown as { __frame: (event: unknown) => void }).__frame({
      type: 'snapshot',
      v: 1,
      generation: 'other',
      seq: 0,
      complete: false,
      viewer: { person: 'user', workspace: 'demo' },
      capabilities: { idempotencyKey: true, fromRevision: true },
      agents: [],
      sessions: [],
    })
  );
  await expect(page.locator('.pool-row').filter({ hasText: 'Review patch' })).toContainText(
    'stale',
    { timeout: 1400 }
  );
  await expect(status).toBeVisible();
  await page.evaluate(() => (window as unknown as { __resume: () => void }).__resume());
  await expect(page.getByTitle('New pool session')).toBeEnabled();
  expect((await events(page)).filter(e => e.cmd === 'pool_attach')).toHaveLength(1);
});

test('transient errors before a replacement snapshot do not restart the watcher', async ({
  page,
}) => {
  await connect(page);
  await page.evaluate(() => (window as unknown as { __gap: () => void }).__gap());
  await expect(page.getByTitle('New pool session')).toBeDisabled();
  await page.evaluate(() => {
    const w = window as unknown as { __frame: (event: unknown) => void; __resume: () => void };
    w.__frame({
      type: 'error',
      fatal: false,
      message: 'retrying',
      generation: 'next',
      v: 1,
      seq: 1,
    });
    w.__resume();
  });
  await expect(page.getByTitle('New pool session')).toBeEnabled({ timeout: 1400 });
  expect((await events(page)).filter(e => e.cmd === 'pool_watch')).toHaveLength(2);
});

test('waking while a message is pending cannot enable a second send or lose the error', async ({
  page,
}) => {
  await connect(page);
  await page.evaluate(() => {
    const w = window as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
      };
      __failSend: () => void;
    };
    const original = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === 'pool_action')
        return new Promise((_, reject) => {
          w.__failSend = () => reject('Please retry later');
        });
      return original(cmd, args);
    };
  });
  await page.locator('.pool-row').filter({ hasText: 'maintainer' }).click();
  const message = page.getByLabel('Agent message');
  await message.fill('One message');
  await page.locator('.pool').getByRole('button', { name: 'Wake & send' }).click();
  await page.locator('.pool').getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText('Waiting for the client…')).toBeVisible();
  await page.evaluate(() =>
    (window as unknown as { __frame: (event: unknown) => void }).__frame({
      type: 'agent.upsert',
      v: 1,
      generation: 'demo',
      seq: 1,
      agent: {
        name: 'maintainer',
        state: 'awake',
        workspace: 'demo',
        currentSession: null,
        repo: 'team/app',
        pendingMessages: 0,
        unackedAlerts: 0,
      },
    })
  );
  const send = page.locator('.pool').getByRole('button', { name: 'Send', exact: true });
  await expect(send).toBeDisabled({ timeout: 1200 });
  await page.evaluate(() => (window as unknown as { __failSend: () => void }).__failSend());
  await expect(page.getByText('Please retry later')).toBeVisible();
  await expect(message).toHaveValue('One message');
  await expect(send).toBeEnabled();
});
