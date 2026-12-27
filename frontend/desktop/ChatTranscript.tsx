import { Check, Copy, Zap } from 'lucide-react';
import { useRunContext } from '../studio/RunContext';
import { HanserMark } from './HanserMark';
import { formatTokens } from './bridge';
import { MarkdownBody } from './MarkdownBody';
import { Turn } from './assistant/Turn';
import type { useAssistant, AgentTurn } from './assistant/session';
import { TranscriptNavigator } from './TranscriptNavigator';
import { Elapsed } from './RunActivity';
import type { Development } from './useDevelopment';
import type { DesktopLayout } from './useDesktopLayout';
import type { ChatDraft } from './useChatDraft';

type Props = {
  agent: ReturnType<typeof useAssistant>;
  composer: ChatDraft;
  development: Development;
  layout: DesktopLayout;
  busy: boolean;
  pendingId?: string;
  modelLabel: string;
  perform: (task: () => Promise<unknown>) => Promise<void>;
  resumeTurn: (turn: AgentTurn) => void;
  canResumeDirectly: (turn: AgentTurn) => boolean;
  setError: (error: string) => void;
};

export function ChatTranscript({
  agent,
  composer,
  development,
  layout,
  busy,
  pendingId,
  modelLabel,
  perform,
  resumeTurn,
  canResumeDirectly,
  setError,
}: Props) {
  const { project } = useRunContext();
  const { visibleMessages, prepareDevelopment, asking, stream, askStartedAt } = development;
  const { following, setScrolledUp, setDraft, input, copied, copyText, bottom, appendFeedback } = composer;
  const { showPane, inspectFile, showMaterials } = layout;
  const conversation = project?.source?.filename === '会话.md';
  const source = project?.source?.content ?? project?.source?.text ?? '';

  return (
    <div style={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <TranscriptNavigator messages={visibleMessages} turns={agent.turns} onInspectFile={inspectFile} />
      <div
        className="scroll transcript"
        onClickCapture={(e) => {
          if (!(e.target instanceof Element) || !e.target.closest('.agentTurn summary, .agentEvidence button')) return;
          const el = e.currentTarget;
          following.current = false;
          requestAnimationFrame(() => {
            if (!el.isConnected) return;
            following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
            setScrolledUp(!following.current);
          });
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          setScrolledUp(!following.current);
        }}
      >
        <div className="column">
          {!conversation && !agent.turns.length && !visibleMessages.length && source && (
            <div className="user sourceText">
              {source.length > 1800 ? (
                <details>
                  <summary>{source.slice(0, 125)}…</summary>
                  {source}
                </details>
              ) : (
                source
              )}
            </div>
          )}
          {conversation && agent.ready && !agent.turns.length && !visibleMessages.length && !busy && source && (
            <div className="agentPending">
              <p>草稿已保存</p>
              <button
                onClick={() => {
                  setDraft(source);
                  input.current?.focus();
                }}
              >
                取回草稿
              </button>
            </div>
          )}
          {[...visibleMessages, ...agent.turns]
            .sort((a, b) => ('created' in a ? a.created : a.time).localeCompare('created' in b ? b.created : b.time))
            .map((m) =>
              'goal' in m ? (
                <Turn
                  key={m.id}
                  turn={m}
                  disabled={busy || (!!agent.running && agent.running.id !== m.id)}
                  refresh={() => void perform(agent.refresh)}
                  resume={() => resumeTurn(m)}
                  resumeLabel={canResumeDirectly(m) ? '继续' : undefined}
                  reply={
                    m.id === pendingId
                      ? (text) => {
                          setDraft(text);
                          input.current?.focus();
                        }
                      : undefined
                  }
                  control={(verb) => void perform(() => agent.control(verb))}
                  materials={showMaterials}
                  develop={(turn) => void perform(() => prepareDevelopment(turn))}
                  onInspectInPane={inspectFile}
                  onOpenGraph={() => showPane('flow')}
                  onQuoteReply={appendFeedback}
                  error={setError}
                />
              ) : (
                <div key={m.id} id={'msg-' + m.id} className={'message ' + m.role}>
                  {m.role === 'assistant' && (
                    <div className="speaker">
                      <HanserMark size={20} />
                      <span>HANSER</span>
                      {m.model && <small className="speakerModel">{m.model}</small>}
                    </div>
                  )}
                  {m.role === 'assistant' ? <MarkdownBody text={m.text} /> : m.text}
                  {m.role === 'assistant' && (
                    <div className="msgFoot">
                      <button
                        className="copyReply"
                        title={copied === m.id ? '已复制' : '复制'}
                        onClick={() => copyText(m.id, m.text)}
                      >
                        {copied === m.id ? <Check /> : <Copy />}
                      </button>
                      {m.usage && (
                        <div className="usageRow">
                          <small className="usage mono">
                            {formatTokens(m.usage.inputTokens)} in / {formatTokens(m.usage.outputTokens)} out
                          </small>
                          {m.usage.cacheReadTokens != null && m.usage.cacheReadTokens > 0 && (
                            <span className="usageCachePill mono">
                              <Zap />
                              {formatTokens(m.usage.cacheReadTokens)}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ),
            )}
          {asking && (
            <div className="message assistant isStreaming">
              <div className="speaker">
                <HanserMark size={20} />
                <span>HANSER</span>
                <small className="speakerModel">{modelLabel}</small>
                <small>
                  <Elapsed since={askStartedAt} />
                </small>
              </div>
              {stream ? <MarkdownBody text={stream} /> : <p className="thinkingPulse">正在思考…</p>}
            </div>
          )}
          <div ref={bottom} />
        </div>
      </div>
    </div>
  );
}
