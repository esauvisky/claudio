import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Attachment } from '@claudio/protocol';
import { type ChatItem, type Segment, type Task, type WritingBlock, activityWords, currentTurnSteps, toSegments } from '../chat.js';
import { clock, useNow } from '../time.js';
import Conversation, { Markdown, type OpenImage } from './Conversation.js';
import Sheet from './Sheet.js';

const STICK_TO_BOTTOM_PX = 80;
const COPIED_MS = 2000;
const NO_TASKS = new Map<string, Task>();
const NO_AGENT = (): null => null;

export type BtwState = {
  id: string;
  question: string;
  attachments: Attachment[];
  items: ChatItem[];
  writing: WritingBlock[];
  running: boolean;
  startedAt: number;
  error: string;
};

function BtwWorking({ segments, startedAt }: { segments: Segment[]; startedAt: number }) {
  const now = useNow(1000);
  const last = currentTurnSteps(segments).at(-1);
  const doing = last !== undefined && last.kind !== 'thinking' && last.result === null ? activityWords(last.tool, last.preview) : null;
  return (
    <p className="working btw-working" role="status">
      <span className="working-pulse">Claude is answering</span>
      {doing !== null && <span className="working-doing"> · {doing}</span>}
      <span className="working-clock"> · {clock(startedAt, now)}</span>
    </p>
  );
}

// Ephemeral modal showing a /btw side question and its live read-only response over the current session.
export default function BtwDialog({
  sessionId,
  folder,
  btw,
  now,
  onClose,
  onOpenImage,
  onError,
}: {
  sessionId: string;
  folder: string | null;
  btw: BtwState | null;
  now: number;
  onClose: () => void;
  onOpenImage: OpenImage;
  onError: (message: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const lastId = useRef<string | null>(null);

  if (btw !== null && btw.id !== lastId.current) {
    lastId.current = btw.id;
    stickToBottom.current = true;
  }

  const ordered = useMemo<ChatItem[]>(() => {
    if (btw === null) return [];
    if (btw.writing.length === 0) return btw.items;
    return [...btw.items, { id: 'writing', role: 'assistant', blocks: btw.writing.map((entry) => entry.block) }];
  }, [btw]);

  const segments = useMemo(() => toSegments(ordered, folder), [ordered, folder]);

  const copyable = useMemo(() => {
    const replies = segments.filter((segment) => segment.kind === 'reply');
    const final = replies.filter((segment) => !segment.interim);
    return (final.length > 0 ? final : replies).map((segment) => segment.text).join('\n\n');
  }, [segments]);

  useLayoutEffect(() => {
    if (btw === null || !stickToBottom.current || scroll.current === null) return;
    scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [btw, segments]);

  const copyAnswer = (): void => {
    void navigator.clipboard.writeText(copyable).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), COPIED_MS);
    });
  };

  return (
    <Sheet open={btw !== null} title="/btw" className="sheet btw-sheet" onClose={onClose}>
      {btw !== null && (
        <>
          <div
            className="btw-scroll"
            ref={scroll}
            onScroll={() => {
              const element = scroll.current!;
              stickToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < STICK_TO_BOTTOM_PX;
            }}
          >
            <div className="btw-question">
              {btw.question.length > 0 && <Markdown text={btw.question} typed sessionId={sessionId} onOpenImage={onOpenImage} onError={onError} />}
              {btw.attachments.length > 0 && (
                <div className="btw-attachments">
                  {btw.attachments.map((attachment) =>
                    attachment.kind === 'file' ? (
                      <span className="said-file" key={attachment.path}>
                        {attachment.name}
                      </span>
                    ) : (
                      <button
                        className="thumb"
                        key={attachment.path}
                        title={`Image #${attachment.number}`}
                        onClick={() => onOpenImage(`/api/uploads?path=${encodeURIComponent(attachment.path)}`, `Image #${attachment.number}`)}
                        aria-label={`Open Image #${attachment.number}`}
                      >
                        <img src={`/api/uploads?path=${encodeURIComponent(attachment.path)}`} alt="" />
                      </button>
                    ),
                  )}
                </div>
              )}
            </div>

            {btw.error.length > 0 && (
              <p className="notice error" role="alert">
                {btw.error}
              </p>
            )}

            {segments.length > 0 && (
              <div className="btw-answer">
                <Conversation
                  sessionId={sessionId}
                  folding={null}
                  folder={folder}
                  segments={segments}
                  tasks={NO_TASKS}
                  taskControls={null}
                  pending={btw.running ? 'running' : null}
                  loaded
                  now={now}
                  turnStartedAt={btw.startedAt}
                  onEditPrompt={null}
                  onEditReply={null}
                  agentPath={NO_AGENT}
                  onOpenImage={onOpenImage}
                  onError={onError}
                />
              </div>
            )}

            {btw.running && <BtwWorking segments={segments} startedAt={btw.startedAt} />}
          </div>

          <footer className="btw-foot">
            <span className="btw-note">Ephemeral · not added to this session</span>
            <div className="btw-actions">
              <button className="button" disabled={copyable.length === 0} onClick={copyAnswer}>
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button className="button accent" onClick={onClose}>
                {btw.running ? 'Cancel' : 'Close'}
              </button>
            </div>
          </footer>
        </>
      )}
    </Sheet>
  );
}