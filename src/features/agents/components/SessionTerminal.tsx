import { sessionName } from '../services/terminal-title';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Copy } from 'lucide-react';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { sessionCall } from '../../../platform/desktop/sessions';
import type { SessionPane, SessionRead } from '../../../shared/contracts/sessions';
import type { Settings } from '../../../shared/contracts/workspace';
import { sessionTerminalSize, terminalInput } from '../services/session-model';
import { createSessionInput } from '../services/session-input';
import { createTerminalFitter } from '../services/terminal-fit';
import { bindTerminalAttachments } from '../lib/terminalAttachments';
import { bindTerminalKeyboard } from '../lib/terminalKeyboard';
import { copyTerminalSelection } from '../lib/terminalClipboard';
import { uploadSessionAttachment } from '../lib/sessionAttachments';
import { terminalFont } from '../lib/terminal-font';
import HideSessionButton from './HideSessionButton';

interface Props {
  connection: string;
  pane: SessionPane;
  settings: Settings;
  onDetach: () => void;
  onHide: () => void;
  onStop: () => void;
  onRemove: () => void;
  onMaximize: () => void;
  arrangeControl?: ReactNode;
  onFocus?: () => void;
  focusRequest?: number;
  voiceInsert?: { text: string; sequence: number } | null;
}
export default function SessionTerminal({
  connection,
  pane,
  settings,
  onDetach,
  onHide,
  onStop,
  onRemove,
  onMaximize,
  arrangeControl,
  onFocus,
  focusRequest = 0,
  voiceInsert,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal | null>(null);
  const lastVoiceInsert = useRef(0);
  const pendingVoiceInsert = useRef<string | null>(null);
  const inputReady = useRef(false);
  useEffect(() => {
    if (!voiceInsert || voiceInsert.sequence === lastVoiceInsert.current) return;
    lastVoiceInsert.current = voiceInsert.sequence;
    if (inputReady.current) {
      terminal.current?.input(`${voiceInsert.text}\r`, true);
      terminal.current?.focus();
    } else pendingVoiceInsert.current = voiceInsert.text;
  }, [voiceInsert]);
  const resizeCurrent = useRef<(() => void) | null>(null);
  const [error, setError] = useState('');
  const [attachmentError, setAttachmentError] = useState('');
  const [takeover, setTakeover] = useState(0);
  const appearance = useRef(settings);
  useEffect(() => {
    appearance.current = settings;
  }, [settings]);
  useEffect(() => {
    if (!host.current) return;
    let disposed = false,
      owned = false,
      replaying = true;
    const client = crypto.randomUUID();
    const term = new Terminal({
      fontSize: appearance.current.terminalFontSize,
      fontFamily: terminalFont(appearance.current.terminalFontFamily),
      lineHeight: appearance.current.terminalLineHeight,
      scrollback: appearance.current.scrollback,
      theme: {
        background: appearance.current.theme === 'light' ? '#fafbfc' : '#111418',
        foreground: appearance.current.theme === 'light' ? '#343b48' : '#c5ccd6',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current);
    terminal.current = term;
    const fitter = createTerminalFitter(
      term,
      () => {
        const size = sessionTerminalSize(fit.proposeDimensions());
        if (size) term.resize(size.cols, size.rows);
      },
      {
        request: callback => requestAnimationFrame(callback),
        cancel: id => cancelAnimationFrame(id),
      }
    );
    const element = host.current;
    element.addEventListener('wheel', fitter.cancel, { capture: true, passive: true });
    element.addEventListener('pointerdown', fitter.cancel, true);
    element.addEventListener('keydown', fitter.cancel, true);
    element.addEventListener('touchstart', fitter.cancel, { capture: true, passive: true });
    const report = (error: unknown) => {
      if (!disposed) {
        setError(String(error));
        owned = false;
      }
    };
    const detachAttachments = bindTerminalAttachments(host.current, term, {
      id: () => pane.id,
      save: (id, file, signal) => uploadSessionAttachment(connection, id, client, file, signal),
      nativePaths: false,
      onError: error => {
        if (!disposed) setAttachmentError(String(error));
      },
    });
    bindTerminalKeyboard(term, error => {
      if (!disposed) setAttachmentError(String(error));
    });
    let resizing: Promise<void> | undefined;
    let pendingSize: { cols: number; rows: number } | undefined;
    const resize = () => {
      if (
        disposed ||
        !owned ||
        replaying ||
        !host.current?.clientWidth ||
        !host.current.clientHeight
      )
        return resizing;
      fitter.fit();
      pendingSize = { cols: term.cols, rows: term.rows };
      // Send one resize at a time; rapid drags replace the pending size.
      if (!resizing)
        resizing = (async () => {
          while (pendingSize && !disposed && owned) {
            const size = pendingSize;
            pendingSize = undefined;
            await sessionCall(connection, 'pane.resize', { id: pane.id, client, ...size });
          }
        })()
          .catch(report)
          .finally(() => {
            resizing = undefined;
          });
      return resizing;
    };
    const observer = new ResizeObserver(resize);
    resizeCurrent.current = resize;
    observer.observe(host.current);
    const heartbeat = setInterval(resize, 15000);
    const inputQueue = createSessionInput(async text => {
      if (!disposed && owned)
        await sessionCall(connection, 'pane.input', { id: pane.id, client, text });
    }, report);
    const input = term.onData(text => {
      text = terminalInput(text);
      if (owned && text) inputQueue.push(text);
    });
    const start = async () => {
      setError('');
      try {
        await sessionCall(connection, 'pane.attach', {
          id: pane.id,
          client,
          takeover: takeover > 0,
        });
        if (disposed) {
          await sessionCall(connection, 'pane.detach', { id: pane.id, client });
          return;
        }
        owned = true;
        inputReady.current = true;
        if (pendingVoiceInsert.current) {
          term.input(`${pendingVoiceInsert.current}\r`, true);
          term.focus();
          pendingVoiceInsert.current = null;
        }
        let after: number | null = null;
        while (!disposed) {
          const result: SessionRead = await sessionCall(connection, 'pane.read', {
            id: pane.id,
            after,
            wait_ms: 20000,
          });
          if (disposed) break;
          if (result.reset) {
            replaying = true;
            fitter.cancel();
            term.reset();
            // Decode the snapshot in its original grid before fitting the view.
            // Otherwise saved cursor moves and soft wraps paint different cells.
            const size = sessionTerminalSize(result.pane);
            if (size) term.resize(size.cols, size.rows);
          }
          const bytes = Uint8Array.from(atob(result.data), c => c.charCodeAt(0));
          await new Promise<void>(resolve => term.write(bytes, resolve));
          if (disposed) break;
          after = result.sequence;
          if (!result.pane.running) {
            owned = false;
            if (result.reset) fitter.fit();
            break;
          }
          if (result.reset) {
            replaying = false;
            await resize();
          }
        }
      } catch (error) {
        report(error);
      }
    };
    void start();
    return () => {
      disposed = true;
      owned = false;
      inputReady.current = false;
      inputQueue.stop();
      clearInterval(heartbeat);
      observer.disconnect();
      input.dispose();
      detachAttachments();
      element.removeEventListener('wheel', fitter.cancel, true);
      element.removeEventListener('pointerdown', fitter.cancel, true);
      element.removeEventListener('keydown', fitter.cancel, true);
      element.removeEventListener('touchstart', fitter.cancel, true);
      fitter.dispose();
      term.dispose();
      terminal.current = null;
      resizeCurrent.current = null;
      void sessionCall(connection, 'pane.detach', { id: pane.id, client }).catch(() => {});
    };
  }, [connection, pane.id, pane.generation, takeover]);
  useEffect(() => {
    const term = terminal.current;
    if (term) {
      term.options.fontFamily = terminalFont(settings.terminalFontFamily);
      term.options.fontSize = settings.terminalFontSize;
      term.options.lineHeight = settings.terminalLineHeight;
      term.options.scrollback = settings.scrollback;
      term.options.theme = {
        background: settings.theme === 'light' ? '#fafbfc' : '#111418',
        foreground: settings.theme === 'light' ? '#343b48' : '#c5ccd6',
      };
      resizeCurrent.current?.();
    }
  }, [
    settings.theme,
    settings.terminalFontFamily,
    settings.terminalFontSize,
    settings.terminalLineHeight,
    settings.scrollback,
  ]);
  useEffect(() => {
    if (focusRequest) terminal.current?.focus();
  }, [focusRequest]);
  const handleTakeover = () => setTakeover(value => value + 1);
  const handleDismissAttachment = () => setAttachmentError('');
  const handleCopy = () =>
    copyTerminalSelection(terminal.current, error => setAttachmentError(String(error)));
  return (
    <section
      className='terminal-pane session-terminal'
      onFocusCapture={onFocus}
      aria-label={`${sessionName(pane)} persistent terminal`}
    >
      <header className='pane-header'>
        <div className='pane-heading'>
          {arrangeControl}
          <strong className='pane-title-text' title={sessionName(pane)}>
            {sessionName(pane)}
          </strong>
        </div>
        <div className='pane-controls'>
          <span
            className={`session-state ${pane.agent.state}`}
            title={`${pane.agent.source}: ${pane.agent.reason}`}
          >
            {pane.agent.state}
          </span>
          <span className='spacer' />
          <HideSessionButton name={sessionName(pane)} onHide={onHide} />
          <button className='icon-button' title='Copy selected terminal text' onClick={handleCopy}>
            <Copy size={12} />
          </button>
          <button title='Maximize or restore session' onClick={onMaximize}>
            Expand
          </button>
          {pane.running ? (
            <button title='Stop process on its machine' onClick={onStop}>
              Stop
            </button>
          ) : (
            <button title='Remove stopped session from its machine' onClick={onRemove}>
              Remove
            </button>
          )}
          <button title='Detach view; keep process running' onClick={onDetach}>
            Detach
          </button>
        </div>
      </header>
      {error && (
        <div className='session-error' role='alert'>
          {error}
          <button onClick={handleTakeover}>Take control / retry</button>
        </div>
      )}
      {attachmentError && (
        <div className='session-error' role='alert'>
          {attachmentError}
          <button onClick={handleDismissAttachment}>Dismiss</button>
        </div>
      )}
      <div className='terminal-host' ref={host} />
      <footer className='pane-footer'>
        <span>{pane.launch.cwd}</span>
        <span>Background session · {pane.agent.kind}</span>
      </footer>
    </section>
  );
}
