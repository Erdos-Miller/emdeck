import { expect, test } from './fixtures/desktop';

test('IDE assistant keeps listening and answers from the live session inventory', async ({
  page,
}) => {
  await page.evaluate(() => {
    const state = window as unknown as {
      __processor?: { onaudioprocess: ((event: unknown) => void) | null };
      AudioContext: new () => unknown;
    };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }),
      },
    });
    state.AudioContext = class {
      sampleRate = 16000;
      destination = {};
      createMediaStreamSource() {
        return { connect() {}, disconnect() {} };
      }
      createScriptProcessor() {
        const processor = { onaudioprocess: null, connect() {}, disconnect() {} };
        state.__processor = processor;
        return processor;
      }
      async resume() {}
      async close() {}
    };
  });
  await page.getByRole('button', { name: 'New terminal', exact: true }).click();
  await page.getByRole('button', { name: 'Claude Claude Code', exact: true }).click();
  await page.getByRole('button', { name: 'Open IDE voice assistant' }).click();
  const assistant = page.getByRole('region', { name: 'IDE voice assistant' });
  await assistant.getByRole('button', { name: 'Listen continuously' }).click();
  await expect(assistant.getByRole('button', { name: 'Stop listening' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(assistant.getByRole('img', { name: 'Live microphone waveform' })).toBeVisible();
  await page.evaluate(() => {
    const processor = (
      window as unknown as {
        __processor: { onaudioprocess: (event: unknown) => void };
      }
    ).__processor;
    const feed = (level: number) =>
      processor.onaudioprocess({
        inputBuffer: { getChannelData: () => new Float32Array(4096).fill(level) },
      });
    feed(0.2);
    feed(0.2);
    feed(0.2);
    feed(0);
    feed(0);
    feed(0);
    feed(0);
  });
  await expect(assistant).toContainText('I can see 1 active session');
  await expect(assistant.getByRole('button', { name: 'Stop listening' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await assistant.getByRole('button', { name: 'Stop listening' }).click();
  await expect(assistant.getByRole('button', { name: 'Listen continuously' })).toHaveAttribute(
    'aria-pressed',
    'false'
  );
  await expect(assistant.getByRole('img', { name: 'Voice waveform at rest' })).toBeVisible();
});

test('Assistant shows the microphone stage and lets setup be cancelled', async ({ page }) => {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: () => new Promise(() => {}) },
    });
    (window as unknown as { AudioContext: new () => unknown }).AudioContext = class {
      async resume() {}
      async close() {}
    };
  });
  await page.getByRole('button', { name: 'Open IDE voice assistant' }).click();
  const assistant = page.getByRole('region', { name: 'IDE voice assistant' });
  await assistant.getByRole('button', { name: 'Listen continuously' }).click();
  await expect(assistant.getByRole('status')).toContainText('Waiting for microphone access');
  await assistant.getByRole('button', { name: 'Cancel setup' }).click();
  await expect(assistant.getByRole('button', { name: 'Listen continuously' })).toBeVisible();
});

test('IDE assistant reviews a routed message before sending it to a Claude terminal', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'New terminal', exact: true }).click();
  await page.getByRole('button', { name: 'Claude Claude Code', exact: true }).click();
  await page.getByRole('button', { name: 'Open IDE voice assistant' }).click();
  const assistant = page.getByRole('region', { name: 'IDE voice assistant' });
  await assistant
    .getByRole('textbox', { name: 'Ask IDE assistant' })
    .fill('Tell the voice assistant session to improve the voice assistant');
  await assistant.getByRole('button', { name: 'Ask assistant' }).click();
  await expect(assistant).toContainText('I prepared a message for your review.');
  await expect(assistant).toContainText('Improve the voice assistant');
  const writes = () =>
    page.evaluate(() =>
      (
        window as unknown as { __emdeckCalls: { command: string; args: Record<string, unknown> }[] }
      ).__emdeckCalls
        .filter(call => call.command === 'terminal_write')
        .map(call => call.args.data)
    );
  expect(await writes()).toEqual([]);
  await assistant.getByRole('button', { name: 'Send to terminal' }).click();
  await expect.poll(writes).toEqual(['Improve the voice assistant\r']);
});
