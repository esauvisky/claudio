export type ChatBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_use'; name: string; input: string; preview: string }
  | { type: 'tool_result'; text: string; isError: boolean }
  | { type: 'other'; label: string };

export type ChatItem = {
  id: string;
  role: 'user' | 'assistant';
  blocks: ChatBlock[];
};

type RawBlock = { type: string; [key: string]: unknown };

// The shape shared by SDK messages, stored history and transcript rows.
type RawMessage = {
  type: string;
  uuid: string;
  message: { content: string | RawBlock[] };
  isMeta?: boolean;
  isSidechain?: boolean;
  isSynthetic?: boolean;
  parent_tool_use_id?: string | null;
};

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  return (content as RawBlock[]).map((block) => (block.type === 'text' ? (block.text as string) : `[${block.type}]`)).join('\n');
}

function toBlock(block: RawBlock): ChatBlock {
  switch (block.type) {
    case 'text':
      return { type: 'text', text: block.text as string };
    case 'thinking':
      return { type: 'thinking', text: block.thinking as string };
    case 'tool_use':
    case 'server_tool_use':
      return {
        type: 'tool_use',
        name: block.name as string,
        input: JSON.stringify(block.input, null, 2),
        // The first string argument is the command, path or pattern for nearly every tool.
        preview: Object.values(block.input as object).find((value) => typeof value === 'string') ?? '',
      };
    case 'tool_result':
      return { type: 'tool_result', text: toolResultText(block.content), isError: block.is_error === true };
    default:
      return { type: 'other', label: block.type };
  }
}

// Returns null for rows that are not part of the visible conversation: injected context, subagent
// traffic, and every non-message row a transcript carries.
export function toChatItem(raw: unknown): ChatItem | null {
  const message = raw as RawMessage;
  if (message.type !== 'user' && message.type !== 'assistant') return null;
  if (message.isMeta === true || message.isSidechain === true || message.isSynthetic === true) return null;
  if (typeof message.parent_tool_use_id === 'string') return null;
  const content = message.message.content;
  const blocks: ChatBlock[] = typeof content === 'string' ? [{ type: 'text', text: content }] : content.map(toBlock);
  return { id: message.uuid, role: message.type, blocks };
}

// History, the replayed buffer and the live stream overlap, so an item that is already shown is replaced.
export function upsertItem(items: ChatItem[], item: ChatItem): ChatItem[] {
  const index = items.findIndex((existing) => existing.id === item.id);
  if (index === -1) return [...items, item];
  return items.with(index, item);
}

type StreamEvent = {
  type: string;
  content_block?: RawBlock;
  delta?: { type: string; text?: string; thinking?: string; partial_json?: string };
};

// Folds one Messages API streaming event into the blocks of the reply being written.
export function applyStreamEvent(blocks: ChatBlock[], event: StreamEvent): ChatBlock[] {
  if (event.type === 'message_start') return [];
  if (event.type === 'content_block_start') {
    const started = toBlock(event.content_block!);
    return [...blocks, started.type === 'tool_use' ? { ...started, input: '' } : started];
  }
  if (event.type !== 'content_block_delta') return blocks;
  const last = blocks.at(-1)!;
  const delta = event.delta!;
  if (delta.type === 'text_delta' && last.type === 'text') return blocks.with(-1, { ...last, text: last.text + delta.text! });
  if (delta.type === 'thinking_delta' && last.type === 'thinking') {
    return blocks.with(-1, { ...last, text: last.text + delta.thinking! });
  }
  if (delta.type === 'input_json_delta' && last.type === 'tool_use') {
    return blocks.with(-1, { ...last, input: last.input + delta.partial_json! });
  }
  return blocks;
}
