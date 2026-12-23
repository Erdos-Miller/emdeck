import { expect, test } from './fixtures/desktop';
import type { Page } from './fixtures/desktop';

const calls = (page: Page, command: string) =>
  page.evaluate(
    name =>
      (
        window as unknown as {
          __emdeckCalls: { command: string; args: Record<string, unknown> }[];
        }
      ).__emdeckCalls
        .filter(call => call.command === name)
        .map(call => call.args),
    command
  );

const output = async (page: Page, text: string) => {
  await page.evaluate(data => {
    (
      window as unknown as { __emdeckEmitTerminal: (id: string, event: unknown) => void }
    ).__emdeckEmitTerminal('pty-0', {
      type: 'data',
      data: Array.from(new TextEncoder().encode(`\x1b[2J\x1b[H${data}`)),
    });
  }, text);
};

// xterm uses cell spans rather than anchors. Move over a visible fragment of
// the reference so its real link provider handles the hover and click.
const linkPoint = async (page: Page, fragment: string) => {
  const row = page.locator('.xterm-rows > div').filter({ hasText: fragment }).first();
  await expect(row).toBeVisible();
  const point = await row.evaluate((element, text) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    let node: Node | null;
    while ((node = walker.nextNode())) {
      if (node instanceof Text) nodes.push(node);
    }
    const content = nodes.map(part => part.textContent).join('');
    let offset = content.indexOf(text) + Math.floor(text.length / 2);
    if (content.indexOf(text) < 0) throw new Error(`No cell containing ${text}`);
    for (const part of nodes) {
      const length = part.textContent?.length ?? 0;
      if (offset >= length) {
        offset -= length;
        continue;
      }
      const range = document.createRange();
      range.setStart(part, offset);
      range.setEnd(part, offset + 1);
      const rect = range.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    }
    throw new Error(`No cell containing ${text}`);
  }, fragment);
  await page.mouse.move(point.x, point.y);
  await expect(page.locator('.terminal-host .xterm-cursor-pointer')).toBeVisible();
  return point;
};

test.beforeEach(async ({ page }) => {
  await page.getByRole('button', { name: 'New terminal', exact: true }).click();
  await page.getByRole('button', { name: 'Claude Claude Code', exact: true }).click();
  await expect.poll(() => calls(page, 'terminal_spawn')).toHaveLength(1);
});

test('clicking a Windows HTML path opens the entire document path without restarting the terminal', async ({
  page,
}) => {
  const path = String.raw`C:\Users\Itadmin\Documents\netsuite-rentals-integration-plan.html`;
  await output(
    page,
    `I've written it up as a single HTML page:\r\n${path}. I haven't opened it yet.`
  );
  const point = await linkPoint(page, 'netsuite-');
  await page.mouse.click(point.x, point.y);
  await expect
    .poll(() => calls(page, 'open_terminal_html'))
    .toEqual([{ root: '/projects/first', cwd: '', path }]);
  expect(await calls(page, 'terminal_spawn')).toHaveLength(1);
  expect(await calls(page, 'terminal_close')).toHaveLength(0);
});

test('a wrapped, quoted document link preserves spaces and opens from the last row', async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 700 });
  await expect
    .poll(async () => (await calls(page, 'terminal_resize')).at(-1)?.cols)
    .toBeLessThan(90);
  const path = String.raw`C:\Users\Example\Documents\a-long-generated-directory\another-directory\Integration plan (final).HTML`;
  await output(page, `See "${path}".`);
  const point = await linkPoint(page, 'HTML');
  await page.mouse.click(point.x, point.y);
  await expect
    .poll(() => calls(page, 'open_terminal_html'))
    .toEqual([{ root: '/projects/first', cwd: '', path }]);
});

test('dragging to select an HTML path does not launch a browser', async ({ page }) => {
  await output(page, 'report.html');
  const start = await linkPoint(page, 'report');
  const end = await linkPoint(page, 'html');
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('.xterm-selection > div')).not.toHaveCount(0);
  expect(await calls(page, 'open_terminal_html')).toHaveLength(0);
});

test('Ctrl-click keeps source locations in the editor and rejects a project-prefix lookalike', async ({
  page,
}) => {
  await output(page, '/projects/first/notes.ts:1:3');
  const point = await linkPoint(page, 'notes.ts');
  await page.mouse.click(point.x, point.y);
  expect(await calls(page, 'read_file')).not.toContainEqual({
    root: '/projects/first',
    path: 'notes.ts',
  });
  await page.keyboard.down('Control');
  await page.mouse.click(point.x, point.y);
  await page.keyboard.up('Control');
  await expect
    .poll(() => calls(page, 'read_file'))
    .toContainEqual({ root: '/projects/first', path: 'notes.ts' });
  expect(await calls(page, 'open_terminal_html')).toHaveLength(0);
  await output(page, '/projects/first-other/private.ts:1');
  const outside = await linkPoint(page, 'private.ts');
  await page.keyboard.down('Control');
  await page.mouse.click(outside.x, outside.y);
  await page.keyboard.up('Control');
  await expect(
    page.getByText("'/projects/first-other/private.ts' is outside this project.", { exact: true })
  ).toBeVisible();
});

test('failed browser opens report an error while leaving the terminal usable', async ({ page }) => {
  await page.evaluate(() => {
    const state = window as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (name: string, args: Record<string, unknown>) => Promise<unknown>;
      };
    };
    const original = state.__TAURI_INTERNALS__.invoke;
    state.__TAURI_INTERNALS__.invoke = (name, args) =>
      name === 'open_terminal_html'
        ? Promise.reject('The HTML file no longer exists.')
        : original(name, args);
  });
  await output(page, 'missing.html');
  const point = await linkPoint(page, 'missing');
  await page.mouse.click(point.x, point.y);
  await expect(page.getByText('The HTML file no longer exists.', { exact: true })).toBeVisible();
  await page.locator('.xterm-helper-textarea').focus();
  await page.keyboard.type('hello');
  await expect
    .poll(async () => (await calls(page, 'terminal_write')).map(call => call.data).join(''))
    .toBe('hello');
});

test('Windows source references accept drive casing and open the project-relative file', async ({
  page,
}) => {
  const root = String.raw`C:\projects\first`;
  await page.evaluate(value => localStorage.setItem('test:startup', JSON.stringify(value)), root);
  await page.reload();
  await page.getByRole('button', { name: 'New terminal', exact: true }).click();
  await page.getByRole('button', { name: 'Claude Claude Code', exact: true }).click();
  await expect.poll(() => calls(page, 'terminal_spawn')).toHaveLength(1);
  await output(page, String.raw`c:\projects\first\src\main.ts:1:3`);
  const point = await linkPoint(page, 'main.ts');
  await page.keyboard.down('Control');
  await page.mouse.click(point.x, point.y);
  await page.keyboard.up('Control');
  await expect.poll(() => calls(page, 'read_file')).toContainEqual({ root, path: 'src/main.ts' });
  expect(await calls(page, 'open_terminal_html')).toHaveLength(0);
});
