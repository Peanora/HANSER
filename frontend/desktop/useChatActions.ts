import { useRunContext } from '../studio/RunContext';
import { preflightChatMcp } from './ChatMcpConnectCard';
import type { useAssistant, AgentTurn } from './assistant/session';
import type { ChatDraft } from './useChatDraft';
import type { Development } from './useDevelopment';
import type { QuickChat } from './assistant/quick';

export function useChatActions({
  agent,
  quick,
  composer,
  development,
  busy,
  loading,
  dir,
  create,
  perform,
}: {
  agent: ReturnType<typeof useAssistant>;
  quick: QuickChat;
  composer: ChatDraft;
  development: Development;
  busy: boolean;
  loading: boolean;
  dir?: string;
  create: (text: string) => Promise<string>;
  perform: (task: () => Promise<unknown>) => Promise<void>;
}) {
  const pid = useRunContext().project?.id;
  const { draft, uploads, setUploads, setDraft, setSourceName, following, setChatMcpIntent, setChatMcpResult } =
    composer;
  const { directChatTurns } = development;
  const inputText =
    draft.trim() ||
    (uploads.length ? (quick.pending ? '已补充附件，请继续。' : '请阅读附件，简要说明内容和可以继续处理的事项。') : '');
  const canSend = !busy && !loading && !!inputText && (!!agent.running || !!quick.brief);

  async function reviewSend() {
    if (!inputText || busy || loading) return;
    const projectId = pid ?? (await create(inputText));
    agent.setGrant({
      projectId,
      text: inputText,
      uploads,
      cap: quick.cap,
      readOnly: quick.readOnly,
      workers: quick.workers,
      execute: quick.execute,
    });
  }

  function canResumeDirectly(turn: AgentTurn) {
    if (turn.workflow) return false;
    const info = quick.brief;
    return (
      !!info &&
      !quick.pending &&
      !turn.external &&
      !turn.calls.some((c) => c.unknown) &&
      info.workers === turn.workers &&
      info.readOnly === turn.readOnly &&
      info.compute === turn.compute &&
      info.execute === !!turn.execute &&
      info.contribute === turn.contribute
    );
  }

  function resumeTurn(turn: AgentTurn) {
    if (!canResumeDirectly(turn)) {
      agent.setGrant({ projectId: turn.owner, text: turn.goal, existing: turn, cap: quick.cap });
      return;
    }
    void perform(async () => {
      const next = await quick.resume(turn);
      following.current = true;
      agent.merge(next);
    });
  }

  async function submitAutoChat(text: string) {
    try {
      const owner = pid ?? (await create(text));
      const created = await quick.submit(owner, text);
      directChatTurns.current.add(created.id);
      agent.merge(created);
      setDraft('');
      setSourceName('');
      setUploads([]);
      following.current = true;
    } catch (err) {
      setDraft(text);
      setUploads(uploads);
      throw err;
    }
  }

  async function send() {
    if (!canSend) return;
    const text = inputText;
    following.current = true;
    if (agent.running) {
      await agent.control('steer', text);
      setDraft('');
      return;
    }
    if (!quick.pending) {
      const mcpDetected = await preflightChatMcp(text, dir);
      if (mcpDetected) {
        setChatMcpIntent(mcpDetected);
        setChatMcpResult(null);
        setDraft('');
        return;
      }
    }
    await submitAutoChat(text);
  }

  return { inputText, canSend, send, reviewSend, submitAutoChat, canResumeDirectly, resumeTurn };
}

export type ChatActions = ReturnType<typeof useChatActions>;
