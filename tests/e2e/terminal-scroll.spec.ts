import { expect, test } from './fixtures/desktop';

test('scrolling up while output streams is never undone by the next output', async ({ page }) => {
  await page.getByRole('button', { name: 'New terminal', exact: true }).click();
  await page.getByRole('button', { name: 'Claude Claude Code', exact: true }).click();
  const screen = page.locator('.terminal-pane .xterm-screen').first();
  await expect(screen).toBeVisible();
  await page.evaluate(() => {
    const { __emdeckEmitTerminal: emit } = window as unknown as {
      __emdeckEmitTerminal: (id: string, event: unknown) => void;
    };
    let count = 0;
    const line = () =>
      emit('pty-0', {
        type: 'data',
        data: Array.from(new TextEncoder().encode(`STREAM ${count++}\r\n`)),
      });
    for (let index = 0; index < 300; index++) line();
    setInterval(line, 50);
  });
  const viewport = page.locator('.terminal-pane .xterm-viewport').first();
  const inHistory = () =>
    viewport.evaluate(
      element => element.scrollTop + element.clientHeight < element.scrollHeight - 200
    );
  await screen.hover();
  const kept: boolean[] = [];
  // The lost scroll depends on where the wheel lands between two outputs, so vary it.
  for (let attempt = 0; attempt < 20; attempt++) {
    await page.waitForTimeout(100 + attempt * 7);
    await page.mouse.wheel(0, -100000);
    await page.waitForTimeout(200);
    kept.push(await inHistory());
    // The view can stop short of lines that arrive during the scroll; repeat until it follows.
    await expect
      .poll(async () => {
        await page.mouse.wheel(0, 100000);
        return inHistory();
      })
      .toBe(false);
  }
  expect(kept).toEqual(Array(20).fill(true));
});
