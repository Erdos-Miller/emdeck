import { expect, test } from './fixtures/desktop';
import type { Page } from './fixtures/desktop';
import type { BlameRequest, BlameResult } from '../../src/shared/contracts/gitBlame';

const initial = 'const first = 1;\nconst second = 2;\nconst third = 3;\n';
const hash = 'a123456789abcdef0123456789abcdef012345678';

const prepare = async (page: Page) => {
  await page.evaluate(
    ({ content, hash }) => {
      const state = window as unknown as Record<string, unknown>;
      const api = state.__TAURI_INTERNALS__ as {
        invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
      };
      const original = api.invoke;
      const calls: { root: string; request: BlameRequest }[] = [];
      state.__blameCalls = calls;
      state.__blameResult = {
        kind: 'committed',
        hash,
        author: 'Ada Example',
        email: 'ada@example.test',
        timestamp: 1735689600,
        summary: 'Keep the processing order stable',
        originalPath: 'src/original notes.ts',
        originalLine: 12,
      } satisfies BlameResult;
      Object.defineProperty(navigator.clipboard, 'writeText', {
        configurable: true,
        value: async (text: string) => {
          state.__blameCopied = text;
        },
      });
      api.invoke = async (command, args = {}) => {
        if (command === 'read_file' && args.path === 'notes.ts')
          return { content, revision: 'initial' };
        if (command !== 'git_blame') return original(command, args);
        calls.push({ root: String(args.root), request: args.request as BlameRequest });
        const result = structuredClone(state.__blameResult);
        if (state.__blameDelay)
          await new Promise<void>(resolve => {
            state.__releaseBlame = resolve;
          });
        if (state.__blameError) throw state.__blameError;
        return result;
      };
    },
    { content: initial, hash }
  );
  await page.getByRole('treeitem', { name: /notes.ts/ }).click();
  await expect(page.getByTestId('code-editor').getByRole('textbox')).toContainText('const second');
};

const gutter = (page: Page, line: number) =>
  page
    .getByTestId('code-editor')
    .locator('.cm-lineNumbers .cm-gutterElement')
    .filter({ hasText: new RegExp(`^${line}$`) });
const popup = (page: Page, line: number) =>
  page.getByRole('dialog', { name: `Git blame for line ${line}`, exact: true });
const calls = (page: Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as {
          __blameCalls: { root: string; request: BlameRequest }[];
        }
      ).__blameCalls
  );

test('right-clicking a line number shows its author and commit on demand without changing the editor or terminal', async ({
  page,
}) => {
  await prepare(page);
  expect(await calls(page)).toEqual([]);
  const editor = page.getByTestId('code-editor');
  const content = editor.getByRole('textbox');
  await content.click();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.insertText('// draft\n');
  await editor.locator('.cm-editor').evaluate(node => node.setAttribute('data-lifetime', 'kept'));
  await page.getByRole('button', { name: 'New terminal', exact: true }).click();
  await page.getByRole('button', { name: 'Terminal Your default shell' }).click();
  const terminal = page.getByRole('region', { name: 'Terminal terminal' }).locator('.xterm');
  await terminal.evaluate(node => node.setAttribute('data-lifetime', 'kept'));
  await gutter(page, 3).click({ button: 'right' });
  const dialog = popup(page, 3);
  await expect(dialog).toContainText('Ada Example');
  await expect(dialog).toContainText('ada@example.test');
  await expect(dialog).toContainText('Keep the processing order stable');
  await expect(dialog).toContainText('src/original notes.ts:12');
  await expect(dialog.locator('time')).toHaveAttribute('datetime', '2025-01-01T00:00:00.000Z');
  expect(await calls(page)).toEqual([
    {
      root: '/projects/first',
      request: { path: 'notes.ts', line: 3, content: `// draft\n${initial}` },
    },
  ]);
  await dialog.getByRole('button', { name: 'Copy commit ID' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Commit copied');
  expect(
    await page.evaluate(() => (window as unknown as Record<string, unknown>).__blameCopied)
  ).toBe(hash);
  await page.screenshot({ path: 'test-results/git-blame-dark.png' });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  });
  await dialog.getByRole('button', { name: 'Copy commit ID' }).click();
  await expect(dialog.getByRole('status')).toHaveText(
    'Could not copy. Select the commit ID to copy it manually.'
  );
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(content).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(content).not.toContainText('// draft');
  await expect(editor.locator('.cm-editor')).toHaveAttribute('data-lifetime', 'kept');
  await expect(terminal).toHaveAttribute('data-lifetime', 'kept');
  expect(
    await page.evaluate(() =>
      (window as unknown as { __emdeckCalls: { command: string }[] }).__emdeckCalls.filter(
        call => call.command === 'save_file'
      )
    )
  ).toEqual([]);
});

test('keyboard access uses the current line and supports no-history and uncommitted results', async ({
  page,
}) => {
  await prepare(page);
  const content = page.getByTestId('code-editor').getByRole('textbox');
  await content.click();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.press('ArrowDown');
  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>).__blameResult = { kind: 'uncommitted' };
  });
  await page.keyboard.press('Shift+F10');
  await expect(popup(page, 2)).toContainText('This line has not been committed yet');
  await expect(popup(page, 2).locator('time')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>).__blameResult = { kind: 'no-history' };
  });
  await gutter(page, 1).click({ button: 'right' });
  await expect(popup(page, 1)).toContainText('This file has no committed history');
  await expect(popup(page, 1).getByRole('button', { name: 'Copy commit ID' })).toHaveCount(0);
  await content.click();
  await expect(popup(page, 1)).toHaveCount(0);
});

test('failed lookups remain retryable and late responses cannot reopen a dismissed popup', async ({
  page,
}) => {
  await prepare(page);
  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>).__blameError =
      'Git blame requires a local Git repository.';
  });
  await gutter(page, 2).click({ button: 'right' });
  await expect(popup(page, 2).getByRole('alert')).toHaveText(
    'Git blame requires a local Git repository.'
  );
  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>).__blameError = null;
  });
  await popup(page, 2).getByRole('button', { name: 'Retry' }).click();
  await expect(popup(page, 2)).toContainText('Ada Example');
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>).__blameDelay = true;
  });
  await gutter(page, 1).click({ button: 'right' });
  await expect(popup(page, 1)).toContainText('Looking up this line');
  await popup(page, 1).getByTitle('Close Git blame').click();
  await page.evaluate(() => {
    (window as unknown as { __releaseBlame: () => void }).__releaseBlame();
  });
  await expect(page.getByRole('dialog', { name: /Git blame/ })).toHaveCount(0);
  expect((await calls(page)).length).toBe(3);
});

test('an earlier pending line cannot overwrite a newer line attribution', async ({ page }) => {
  await prepare(page);
  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>).__blameDelay = true;
  });
  await gutter(page, 1).click({ button: 'right' });
  await expect(popup(page, 1)).toContainText('Looking up this line');
  await page.evaluate(() => {
    const state = window as unknown as Record<string, unknown>;
    state.__blameDelay = false;
    state.__blameResult = { kind: 'uncommitted' };
  });
  await gutter(page, 3).click({ button: 'right' });
  await expect(popup(page, 3)).toContainText('This line has not been committed yet');
  await page.evaluate(() => {
    (window as unknown as { __releaseBlame: () => void }).__releaseBlame();
  });
  await expect(popup(page, 3)).not.toContainText('Ada Example');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('code-editor').getByRole('textbox')).toBeFocused();
});

test('blame stays inside a small light window and leaves terminal and editor lifetimes intact', async ({
  page,
}) => {
  await prepare(page);
  await page.getByTitle('Settings', { exact: true }).click();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.setViewportSize({ width: 900, height: 640 });
  await page.evaluate(() => {
    const state = window as unknown as {
      __blameResult: Extract<BlameResult, { kind: 'committed' }>;
    };
    state.__blameResult.author = 'An author with a long display name';
    state.__blameResult.summary = 'An explanatory commit message '.repeat(18);
  });
  await gutter(page, 2).click({ button: 'right' });
  await expect(popup(page, 2)).toContainText('An author with a long display name');
  const bounds = await popup(page, 2).boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(900);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(640);
  await popup(page, 2).getByRole('button', { name: 'Copy commit ID' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/git-blame-light-small.png' });
});
