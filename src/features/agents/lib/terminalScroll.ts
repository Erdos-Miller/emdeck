/**
 * Let user input cancel a pending layout restore, and keep wheel scrolling that
 * xterm drops while output is streaming.
 *
 * After following output, xterm ignores the next scroll event because it moved
 * the viewport itself. The browser merges a wheel scroll into that same event,
 * so xterm keeps its old position and the next output undoes the scroll.
 * Repeating the event is safe: xterm derives the position from the element, so
 * a scroll it already handled moves nothing.
 */
export const bindTerminalScroll = (host: HTMLElement, cancelRestore: () => void) => {
  const viewport = host.querySelector<HTMLElement>('.xterm-viewport');
  let before: number | undefined;
  let frame = 0;
  const wheel = () => {
    cancelRestore();
    if (!viewport) return;
    before ??= viewport.scrollTop;
    // Scroll events run before animation frames, so later ones are not from this wheel.
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      before = undefined;
    });
  };
  const scroll = () => {
    // Following output only moves down, so moving up is always the user.
    const up = viewport && before !== undefined && viewport.scrollTop < before;
    before = undefined;
    if (up) viewport.dispatchEvent(new Event('scroll'));
  };
  host.addEventListener('wheel', wheel, { capture: true, passive: true });
  host.addEventListener('pointerdown', cancelRestore, true);
  host.addEventListener('keydown', cancelRestore, true);
  host.addEventListener('touchstart', cancelRestore, { capture: true, passive: true });
  // Registered after xterm opens, so this runs once xterm has seen the event.
  viewport?.addEventListener('scroll', scroll);
  return () => {
    cancelAnimationFrame(frame);
    host.removeEventListener('wheel', wheel, true);
    host.removeEventListener('pointerdown', cancelRestore, true);
    host.removeEventListener('keydown', cancelRestore, true);
    host.removeEventListener('touchstart', cancelRestore, true);
    viewport?.removeEventListener('scroll', scroll);
  };
};
