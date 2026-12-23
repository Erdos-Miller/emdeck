import { Mic, Send, X } from 'lucide-react';
import { useState } from 'react';
import { call, native } from '../../platform/desktop/api';
import { paneName, sessionName } from '../../features/agents/services/terminal-title';
import type { WorkspaceController } from '../hooks/useWorkspace';
import type { TerminalSessions } from '../hooks/useTerminalSessions';
import { useAssistantListening } from '../hooks/useAssistantListening';
import { useAssistantVoice } from '../hooks/useAssistantVoice';
import VoiceWaveform from './VoiceWaveform';

type Proposal = { sessionId: string; message: string };
type Reply = { answer: string; proposal?: Proposal | null };
type Session = { id: string; name: string; status: string };

const decodeReply = (value: string, sessions: Session[]): Reply => {
  try {
    const match = value.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(match?.[0] ?? value) as Reply;
    if (typeof parsed.answer !== 'string') throw new Error('Missing answer');
    const proposal = parsed.proposal;
    if (
      !proposal ||
      !sessions.some(session => session.id === proposal.sessionId) ||
      typeof proposal.message !== 'string' ||
      !proposal.message.trim()
    )
      return { answer: parsed.answer };
    const message = Array.from(proposal.message, character =>
      character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127 ? ' ' : character
    )
      .join('')
      .trim()
      .slice(0, 4000);
    return { answer: parsed.answer, proposal: { sessionId: proposal.sessionId, message } };
  } catch {
    return { answer: value.trim() };
  }
};

export default function VoiceAssistant({
  model,
  workspace,
  onInsert,
  open,
  onOpenChange,
}: {
  model: WorkspaceController;
  workspace: TerminalSessions;
  onInsert: (request: { key: string; text: string; sequence: number }) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState(
    'Ask about sessions or tell me which session needs a message.'
  );
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [lastHeard, setLastHeard] = useState('');
  const [history, setHistory] = useState<{ user: string; assistant: string }[]>([]);
  const output = useAssistantVoice(open);
  const sessions: Session[] = [
    ...model.panes.map(pane => ({
      id: `terminal:${pane.id}`,
      name: paneName(pane),
      status: model.paneStates[pane.id] ?? 'starting',
    })),
    ...workspace.background.sessions.map(session => ({
      id: session.key,
      name: `${sessionName(session.pane)} (${session.workspace}, ${session.machine.profile.name})`,
      status: !session.machine.connection
        ? 'offline'
        : session.pane.running
          ? session.pane.agent.state
          : 'exited',
    })),
  ];
  const ask = async (text: string) => {
    const question = text.trim();
    if (!question || busy) return;
    output.cancel();
    setDraft('');
    setLastHeard(question);
    setBusy(true);
    setProposal(null);
    try {
      const active = sessions.filter(
        session => !['exited', 'error', 'offline'].includes(session.status)
      );
      let reply: Reply;
      if (/\b(how many|number of|count)\b.*\b(sessions|terminals|agents)\b/i.test(question)) {
        reply = {
          answer: `I can see ${active.length} active ${active.length === 1 ? 'session' : 'sessions'} in this IDE window.`,
        };
      } else {
        if (!native)
          throw new Error('The assistant needs the desktop app and a signed-in Codex CLI.');
        const prompt = [
          'You are Emdeck’s IDE voice assistant. Answer the user based only on the supplied session inventory and conversation. Do not call tools or inspect files. Never claim to have sent a message or performed an action.',
          'Return JSON only: {"answer":"short conversational reply","proposal":null} or {"answer":"short conversational reply","proposal":{"sessionId":"exact ID from inventory","message":"message to insert"}}.',
          'When the user asks to tell, ask, or instruct a session, propose the exact message and target ID. If target is ambiguous, ask which session. You cannot approve prompts, run commands, or send messages yourself. The user reviews and explicitly sends each proposal.',
          `Sessions: ${JSON.stringify(sessions)}`,
          `Recent conversation: ${JSON.stringify(history.slice(-6))}`,
          `User: ${question}`,
        ].join('\n');
        reply = decodeReply(await call('assistant_ask', { prompt }), sessions);
      }
      setAnswer(reply.answer);
      setProposal(reply.proposal ?? null);
      setHistory(previous => [...previous.slice(-5), { user: question, assistant: reply.answer }]);
      await output.speak(reply.answer);
    } catch (cause) {
      setAnswer(String(cause));
    } finally {
      setBusy(false);
    }
  };
  const voice = useAssistantListening(ask);
  const mode = output.speaking ? 'speaking' : voice.listening ? 'listening' : 'idle';
  const activity = voice.preparing
    ? voice.stage
    : voice.transcribing
      ? 'Transcribing locally…'
      : busy && !output.speaking
        ? 'Thinking…'
        : output.speaking
          ? 'Assistant speaking'
          : voice.listening
            ? 'Listening for your voice'
            : 'Ready when you are';
  const handleTriggerClick = () => {
    output.unlock();
    if (open && (voice.listening || voice.preparing)) voice.toggle();
    if (open) output.cancel();
    onOpenChange(!open);
  };
  const handleCloseClick = () => {
    if (voice.listening || voice.preparing) voice.toggle();
    output.cancel();
    onOpenChange(false);
  };
  const handleDismiss = () => setProposal(null);
  const handleAsk = () => {
    output.unlock();
    void ask(draft);
  };
  const handleListenClick = () => {
    output.unlock();
    if (voice.listening || voice.preparing) output.cancel();
    voice.toggle();
  };
  const handleInput: React.ChangeEventHandler<HTMLInputElement> = event =>
    setDraft(event.target.value);
  const handleKeyDown: React.KeyboardEventHandler<HTMLInputElement> = event => {
    if (event.key === 'Enter') handleAsk();
  };
  const handleInsert = () => {
    if (!proposal || !sessions.some(session => session.id === proposal.sessionId)) return;
    if (proposal.sessionId.startsWith('terminal:')) {
      const id = proposal.sessionId.slice('terminal:'.length);
      workspace.showSessions([proposal.sessionId]);
      model.focusAgent(id);
      workspace.setSelectedBackground(null);
    } else {
      const target = workspace.background.sessions.find(
        session => session.key === proposal.sessionId
      );
      if (!target?.machine.connection || !target.pane.running) {
        setAnswer(
          'That background session is unavailable. Reconnect it before sending the message.'
        );
        return;
      }
      workspace.setView('workspaces');
      workspace.selectBackground(target);
    }
    model.setTerminalVisible(true);
    onInsert({ key: proposal.sessionId, text: proposal.message, sequence: Date.now() });
    setAnswer('Sent to the selected terminal.');
    setProposal(null);
  };
  return (
    <div className='voice-assistant'>
      <button
        className='voice-assistant-trigger'
        aria-label='Open IDE voice assistant'
        aria-expanded={open}
        onClick={handleTriggerClick}
      >
        <Mic size={18} /> Assistant
      </button>
      {open && (
        <section className='voice-assistant-panel' aria-label='IDE voice assistant'>
          <header>
            <strong>IDE assistant</strong>
            <button className='icon-button' aria-label='Close assistant' onClick={handleCloseClick}>
              <X size={16} />
            </button>
          </header>
          <div className='voice-assistant-controls'>
            <span>ChatGPT subscription · local speech</span>
            <button
              className={voice.listening ? 'button primary' : 'button secondary'}
              aria-pressed={voice.listening || voice.preparing}
              onClick={handleListenClick}
            >
              <Mic size={14} />{' '}
              {voice.preparing
                ? 'Cancel setup'
                : voice.listening
                  ? 'Stop listening'
                  : 'Listen continuously'}
            </button>
          </div>
          <div className='voice-assistant-signal'>
            <VoiceWaveform mode={mode} level={mode === 'speaking' ? output.level : voice.level} />
            <div className='voice-assistant-signal-labels'>
              <span role='status'>{activity}</span>
              <span>
                {output.status === 'ready'
                  ? 'Natural voice ready'
                  : output.status === 'loading'
                    ? `Loading natural voice${output.progress ? ` ${output.progress}%` : '…'}`
                    : 'System voice fallback'}
              </span>
            </div>
            {output.error && <p className='voice-assistant-voice-error'>{output.error}</p>}
            {voice.preparing && voice.progress > 0 && (
              <div className='voice-assistant-progress' aria-label='Speech model download progress'>
                <span style={{ width: `${voice.progress}%` }} />
              </div>
            )}
          </div>
          <div className='voice-assistant-conversation' aria-live='polite'>
            {lastHeard && (
              <p className='voice-assistant-user'>
                <strong>You</strong> {lastHeard}
              </p>
            )}
            <p className='voice-assistant-answer'>
              <strong>Assistant</strong> {answer}
            </p>
          </div>
          {voice.error && <p role='alert'>{voice.error}</p>}
          {proposal && (
            <div className='voice-assistant-proposal'>
              <strong>
                Review message for{' '}
                {sessions.find(session => session.id === proposal.sessionId)?.name}
              </strong>
              <p>{proposal.message}</p>
              <button className='button primary' onClick={handleInsert}>
                Send to terminal
              </button>
              <button className='button secondary' onClick={handleDismiss}>
                Dismiss
              </button>
            </div>
          )}
          <div className='voice-assistant-input'>
            <input
              aria-label='Ask IDE assistant'
              placeholder='Ask or give an instruction…'
              value={draft}
              onChange={handleInput}
              onKeyDown={handleKeyDown}
            />
            <button
              className='icon-button'
              aria-label='Ask assistant'
              disabled={busy || !draft.trim()}
              onClick={handleAsk}
            >
              <Send size={16} />
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
