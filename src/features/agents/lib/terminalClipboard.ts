import type { Terminal } from '@xterm/xterm';

/** Copy within the initiating gesture so desktop webviews can use their native clipboard. */
export const copyTerminalSelection = (term: Terminal | null, onError: (error: unknown) => void) => {
  const text = term?.getSelection() ?? '';
  if (!text) {
    onError('Select terminal text before copying.');
    return;
  }

  const previousFocus = document.activeElement;
  const input = document.createElement('textarea');
  input.value = text;
  input.setAttribute('aria-hidden', 'true');
  input.style.position = 'fixed';
  input.style.opacity = '0';
  document.body.append(input);

  let copied = false;
  try {
    input.focus();
    input.select();
    copied = document.execCommand('copy');
  } catch {
    // Some webviews deny the legacy command; try the async clipboard below.
  } finally {
    input.remove();
    if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
  }

  if (!copied) {
    if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(text).catch(onError);
    else onError('Could not copy terminal text to the clipboard.');
  }
};
