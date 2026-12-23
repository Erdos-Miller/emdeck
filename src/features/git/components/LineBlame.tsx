import { Copy, GitCommitHorizontal, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BlameContext, BlamePort, BlameResult } from '../../../shared/contracts/gitBlame';
import { useLatest } from '../../../shared/hooks/useLatest';

type LoadState =
  { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; result: BlameResult };

export default function LineBlame({
  context,
  read,
  onClose,
}: {
  context: BlameContext;
  read: BlamePort['read'];
  onClose: (restoreFocus: boolean) => void;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const callbacks = useLatest({ read, onClose });
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [copyStatus, setCopyStatus] = useState('');
  useEffect(() => {
    let cancelled = false;
    const { path, line, content } = context;
    void callbacks.current.read({ path, line, content }).then(
      result => {
        if (!cancelled) setState({ kind: 'ready', result });
      },
      error => {
        if (!cancelled) setState({ kind: 'error', message: String(error) });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [context, attempt, callbacks]);
  useLayoutEffect(() => {
    const node = panel.current;
    if (!node) return;
    const position = () => {
      node.style.left = `${Math.max(8, Math.min(context.x, window.innerWidth - node.offsetWidth - 8))}px`;
      node.style.top = `${Math.max(8, Math.min(context.y, window.innerHeight - node.offsetHeight - 8))}px`;
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(node);
    window.addEventListener('resize', position);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
    };
  }, [context, state, copyStatus]);
  useEffect(() => {
    closeButton.current?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target))
        callbacks.current.onClose(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        callbacks.current.onClose(true);
      }
      if (event.key === 'Tab') {
        const buttons = panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
        if (!buttons?.length) return;
        const first = buttons[0],
          last = buttons[buttons.length - 1];
        if (
          (event.shiftKey && document.activeElement === first) ||
          (!event.shiftKey && document.activeElement === last)
        ) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    };
    document.addEventListener('pointerdown', outside, true);
    panel.current?.addEventListener('keydown', key);
    const node = panel.current;
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      node?.removeEventListener('keydown', key);
    };
  }, [callbacks]);
  const handleClose = () => onClose(true);
  const handleRetry = () => {
    setState({ kind: 'loading' });
    setCopyStatus('');
    setAttempt(value => value + 1);
  };
  const handleCopy = async () => {
    if (state.kind !== 'ready' || state.result.kind !== 'committed') return;
    try {
      await navigator.clipboard.writeText(state.result.hash);
      setCopyStatus('Commit copied');
    } catch {
      setCopyStatus('Could not copy. Select the commit ID to copy it manually.');
    }
  };
  const result = state.kind === 'ready' ? state.result : null;
  const committed = result?.kind === 'committed' ? result : null;
  const date = committed ? new Date(committed.timestamp * 1000) : null;
  const validDate = date && Number.isFinite(date.getTime()) ? date : null;
  return createPortal(
    <dialog
      className='git-blame-popover popover'
      open
      aria-label={`Git blame for line ${context.line}`}
      ref={panel}
    >
      <header>
        <GitCommitHorizontal size={16} />
        <strong>Git blame</strong>
        <span>Line {context.line}</span>
        <button
          ref={closeButton}
          className='icon-button'
          title='Close Git blame'
          onClick={handleClose}
        >
          <X size={15} />
        </button>
      </header>
      <p className='blame-file'>{context.path}</p>
      {state.kind === 'loading' && <p role='status'>Looking up this line…</p>}
      {state.kind === 'error' && (
        <>
          <p role='alert'>{state.message}</p>
          <button className='button secondary' onClick={handleRetry}>
            Retry
          </button>
        </>
      )}
      {committed && (
        <>
          <p className='blame-author'>
            <strong>{committed.author}</strong>
            <span>{committed.email}</span>
          </p>
          {validDate ? (
            <time dateTime={validDate.toISOString()}>{validDate.toLocaleString()}</time>
          ) : (
            <span>Date unavailable</span>
          )}
          <p className='blame-summary'>{committed.summary}</p>
          <p className='blame-origin'>
            Originally {committed.originalPath}:{committed.originalLine}
          </p>
          <code className='blame-hash'>{committed.hash}</code>
          <button className='button secondary' onClick={handleCopy}>
            <Copy size={13} />
            Copy commit ID
          </button>
          {copyStatus && <p role='status'>{copyStatus}</p>}
        </>
      )}
      {result?.kind === 'uncommitted' && <p>This line has not been committed yet.</p>}
      {result?.kind === 'no-history' && (
        <p>This file has no committed history in this repository.</p>
      )}
    </dialog>,
    document.body
  );
}
