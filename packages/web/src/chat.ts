export type Picture = { src: string };

export type ChatBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'image'; picture: Picture }
  | { type: 'tool_use'; id: string; name: string; args: Record<string, unknown>; input: string; preview: string }
  | { type: 'tool_result'; toolUseId: string; text: string; pictures: Picture[]; isError: boolean }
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

// The tool claudio gives every session it runs, so Claude can put an image in front of the owner.
export const SHOW_IMAGE_TOOL = 'mcp__claudio__show_image';

function toPicture(block: RawBlock): Picture {
  // The daemon's echo of a sent message points at the upload; everything else carries the bytes.
  const source = block.source as { type: 'base64'; media_type: string; data: string } | { type: 'url'; url: string };
  return { src: source.type === 'url' ? source.url : `data:${source.media_type};base64,${source.data}` };
}

function toolResultParts(content: unknown): { text: string; pictures: Picture[] } {
  if (typeof content === 'string') return { text: content, pictures: [] };
  const blocks = content as RawBlock[];
  return {
    text: blocks
      .filter((block) => block.type !== 'image')
      .map((block) => (block.type === 'text' ? (block.text as string) : `[${block.type}]`))
      .join('\n'),
    pictures: blocks.filter((block) => block.type === 'image').map(toPicture),
  };
}

function toolPreview(name: string, args: Record<string, unknown>): string {
  // A question's own text says more than any argument. The arguments are still empty while the call streams in.
  if (name === 'AskUserQuestion' && args.questions !== undefined) return (args.questions as Array<{ question: string }>)[0]!.question;
  // The first string argument is the command, path or pattern for nearly every tool.
  return Object.values(args).find((value) => typeof value === 'string') ?? '';
}

function toolLabel(name: string): string {
  if (name === 'AskUserQuestion') return 'Question';
  // mcp__server__tool reads as "server tool".
  return name.replace(/^mcp__/, '').replaceAll('__', ' ');
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

// What a session is doing, in words, from the tool it called last and that call's first string argument.
// What a running session is doing, in two or three words, for the sessions list: the tool, never its arguments.
export function activityName(tool: string): string {
  switch (tool) {
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return 'Editing';
    case 'Read':
      return 'Reading';
    case 'Grep':
    case 'Glob':
      return 'Searching';
    case 'WebFetch':
      return 'Fetching a page';
    case 'WebSearch':
      return 'Searching the web';
    case 'Task':
    case 'Agent':
      return 'Running an agent';
    case 'TodoWrite':
      return 'Updating its plan';
    case 'AskUserQuestion':
      return 'Asking you';
    case SHOW_IMAGE_TOOL:
      return 'Showing you an image';
  }
  return `Running ${toolLabel(tool)}`;
}

export function activityWords(tool: string, target: string): string {
  switch (tool) {
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return `Editing ${baseName(target)}`;
    case 'Read':
      return `Reading ${baseName(target)}`;
    case 'Bash':
      return `Running ${target}`;
    case 'Grep':
    case 'Glob':
      return `Searching for ${target}`;
    case 'WebFetch':
      return `Fetching ${URL.canParse(target) ? new URL(target).host : target}`;
    case 'WebSearch':
      return `Searching the web for ${target}`;
    case 'Task':
    case 'Agent':
      return `Agent: ${target}`;
    case 'TodoWrite':
      return 'Updating its plan';
    case 'AskUserQuestion':
      return 'Asking you';
    case SHOW_IMAGE_TOOL:
      return 'Showing you an image';
  }
  return `${toolLabel(tool)} ${target}`.trim();
}

function toBlock(block: RawBlock): ChatBlock {
  switch (block.type) {
    case 'text':
      return { type: 'text', text: block.text as string };
    case 'thinking':
      return { type: 'thinking', text: block.thinking as string };
    case 'image':
      return { type: 'image', picture: toPicture(block) };
    case 'tool_use':
    case 'server_tool_use': {
      const args = block.input as Record<string, unknown>;
      return {
        type: 'tool_use',
        id: block.id as string,
        name: block.name as string,
        args,
        input: JSON.stringify(args, null, 2),
        preview: toolPreview(block.name as string, args),
      };
    }
    case 'tool_result':
      return {
        type: 'tool_result',
        toolUseId: block.tool_use_id as string,
        ...toolResultParts(block.content),
        isError: block.is_error === true,
      };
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

// One block of the reply Claude is still writing, with its position in that reply.
export type WritingBlock = { index: number; block: ChatBlock };

type StreamEvent = {
  type: string;
  index?: number;
  content_block?: RawBlock;
  delta?: { type: string; text?: string; thinking?: string; partial_json?: string };
};

function applyDelta(block: ChatBlock, delta: NonNullable<StreamEvent['delta']>): ChatBlock {
  if (delta.type === 'text_delta' && block.type === 'text') return { ...block, text: block.text + delta.text! };
  if (delta.type === 'thinking_delta' && block.type === 'thinking') return { ...block, text: block.text + delta.thinking! };
  if (delta.type === 'input_json_delta' && block.type === 'tool_use') return { ...block, input: block.input + delta.partial_json! };
  return block;
}

// Folds one Messages API streaming event into the blocks of the reply being written.
export function applyStreamEvent(writing: WritingBlock[], event: StreamEvent): WritingBlock[] {
  if (event.type === 'message_start') return [];
  if (event.type === 'content_block_start') {
    const started = toBlock(event.content_block!);
    return [...writing, { index: event.index!, block: started.type === 'tool_use' ? { ...started, input: '' } : started }];
  }
  if (event.type !== 'content_block_delta') return writing;
  const position = writing.findIndex((entry) => entry.index === event.index);
  if (position === -1) throw new Error(`stream delta for block ${event.index}, which never started`);
  return writing.with(position, { index: event.index!, block: applyDelta(writing[position]!.block, event.delta!) });
}

// A finished block arrives as a whole message and then stands in the conversation itself. Blocks finish
// in order, so the ones that message carries are the oldest still being written.
export function dropFinished(writing: WritingBlock[], finished: ChatItem): WritingBlock[] {
  return writing.slice(finished.blocks.length);
}

// One thing Claude did between two pieces of text: a tool call with its result, a stretch of thinking, or
// an image it showed the owner with the show-image tool.
export type Step = {
  key: string;
  kind: 'tool' | 'thinking' | 'image';
  // The id of the tool call, which the SDK's task events name. Null for thinking.
  toolUseId: string | null;
  // The tool's own name, as the SDK reports it.
  tool: string;
  name: string;
  preview: string;
  // The arguments of a finished call. Empty for thinking, and while a call is still being written.
  args: Record<string, unknown>;
  // The thinking text, or the arguments as they stream in.
  input: string;
  // null while the tool has not answered, and for thinking, which has no result.
  result: { text: string; pictures: Picture[]; isError: boolean } | null;
};

// The conversation as it is read: what the user said, what Claude said, and the work in between as one run.
// An attachment of the user's message: the name it goes by, and the image itself when it is one.
export type SaidAttachment = { name: string; picture: Picture | null };

export type Segment =
  | { kind: 'said'; key: string; text: string; attachments: SaidAttachment[] }
  | { kind: 'reply'; key: string; text: string }
  | { kind: 'note'; key: string; label: string }
  | { kind: 'work'; key: string; steps: Step[] };

// `folder` is the session's working directory when it is known; paths under it are shown relative to it.
export function toSegments(items: ChatItem[], folder: string | null): Segment[] {
  const prefix = folder === null || folder.length === 0 ? null : `${folder}/`;
  const segments: Segment[] = [];
  const stepsById = new Map<string, Step>();

  const addStep = (step: Step): void => {
    const last = segments.at(-1);
    if (last !== undefined && last.kind === 'work') last.steps.push(step);
    else segments.push({ kind: 'work', key: step.key, steps: [step] });
  };

  for (const item of items) {
    // The user's message the attachments of this item go into. The daemon writes them after its text, each
    // under the token the composer wrote for it, an image's token right before the image.
    let said: Extract<Segment, { kind: 'said' }> | null = null;
    const saidFor = (key: string): Extract<Segment, { kind: 'said' }> => {
      if (said === null) {
        said = { kind: 'said', key, text: '', attachments: [] };
        segments.push(said);
      }
      return said;
    };
    item.blocks.forEach((block, index) => {
      const key = `${item.id}:${index}`;
      switch (block.type) {
        case 'text': {
          if (item.role !== 'user') {
            segments.push({ kind: 'reply', key, text: block.text });
            return;
          }
          // A file's label carries its path for Claude; the owner knows the file by its name.
          const label = /^(?:(\[Image #\d+\])$|\[File #\d+: (.+)\] \/)/.exec(block.text);
          if (label !== null) {
            saidFor(key).attachments.push({ name: label[1] ?? label[2]!, picture: null });
            return;
          }
          said = { kind: 'said', key, text: block.text, attachments: [] };
          segments.push(said);
          return;
        }
        case 'image': {
          const attachments = saidFor(key).attachments;
          const last = attachments.at(-1);
          if (last !== undefined && last.picture === null && last.name.startsWith('[Image #')) last.picture = block.picture;
          else attachments.push({ name: 'Image', picture: block.picture });
          return;
        }
        case 'thinking':
          // Stored transcripts keep only the signature of a thinking block, so its text is empty there.
          if (block.text.length > 0) {
            addStep({ key, kind: 'thinking', toolUseId: null, tool: 'Thinking', name: 'Thinking', preview: block.text, args: {}, input: block.text, result: null });
          }
          return;
        case 'tool_use': {
          const step: Step = {
            key,
            kind: block.name === SHOW_IMAGE_TOOL ? 'image' : 'tool',
            toolUseId: block.id,
            tool: block.name,
            name: toolLabel(block.name),
            preview: prefix !== null && block.preview.startsWith(prefix) ? block.preview.slice(prefix.length) : block.preview,
            args: block.args,
            input: block.input,
            result: null,
          };
          stepsById.set(block.id, step);
          addStep(step);
          return;
        }
        case 'tool_result': {
          const result = { text: block.text, pictures: block.pictures, isError: block.isError };
          const step = stepsById.get(block.toolUseId);
          // The call is missing when a client joins mid-turn and the replay starts after it.
          if (step === undefined) addStep({ key, kind: 'tool', toolUseId: block.toolUseId, tool: '', name: 'Tool result', preview: '', args: {}, input: '', result });
          else step.result = result;
          return;
        }
        case 'other':
          segments.push({ kind: 'note', key, label: block.label });
      }
    });
  }
  return segments;
}

// The steps since the user last spoke: the work of the turn in progress, or of the last one.
export function currentTurnSteps(segments: Segment[]): Step[] {
  const lastSaid = segments.findLastIndex((segment) => segment.kind === 'said');
  return segments.slice(lastSaid + 1).flatMap((segment) => (segment.kind === 'work' ? segment.steps : []));
}

const EDIT_TOOLS = ['Edit', 'MultiEdit', 'Write', 'NotebookEdit'];

export type TurnSummary = { files: string[]; commands: string[]; failed: number };

// What one turn did to the computer: the files it changed, the commands it ran and how many calls failed.
export function summarizeTurn(steps: Step[]): TurnSummary {
  const tools = steps.filter((step) => step.kind === 'tool');
  return {
    files: [...new Set(tools.filter((step) => EDIT_TOOLS.includes(step.tool)).map((step) => step.preview))],
    commands: tools.filter((step) => step.tool === 'Bash').map((step) => step.preview),
    failed: tools.filter((step) => step.result !== null && step.result.isError).length,
  };
}

// A task a tool call started, such as a subagent or a background command, as the SDK reports its progress.
export type Task = {
  description: string;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  toolUses: number;
  durationMs: number;
  lastTool: string | null;
  // The model's one-line account of what the task is doing, or once it ends, of what it did.
  summary: string | null;
};

type TaskEvent =
  | { subtype: 'task_started'; tool_use_id?: string; description: string }
  | {
      subtype: 'task_progress';
      tool_use_id?: string;
      description: string;
      usage: { tool_uses: number; duration_ms: number };
      last_tool_name?: string;
      summary?: string;
    }
  | {
      subtype: 'task_notification';
      tool_use_id?: string;
      status: 'completed' | 'failed' | 'stopped';
      summary: string;
      usage?: { tool_uses: number; duration_ms: number };
    };

const TASK_EVENTS = ['task_started', 'task_progress', 'task_notification'];

export function isTaskEvent(raw: { type: string; subtype?: string }): boolean {
  return raw.type === 'system' && TASK_EVENTS.includes(raw.subtype!);
}

// Folds one task event into the tasks, keyed by the tool call that started each. A task no tool call
// started has nowhere to show, so it is left out.
export function applyTaskEvent(tasks: Map<string, Task>, raw: unknown): Map<string, Task> {
  const event = raw as TaskEvent;
  if (event.tool_use_id === undefined) return tasks;
  const id = event.tool_use_id;
  const next = new Map(tasks);
  if (event.subtype === 'task_started') {
    next.set(id, { description: event.description, status: 'running', toolUses: 0, durationMs: 0, lastTool: null, summary: null });
    return next;
  }
  // A client that joined after the task started has missed its start event.
  const known = tasks.get(id) ?? { description: '', status: 'running', toolUses: 0, durationMs: 0, lastTool: null, summary: null };
  if (event.subtype === 'task_progress') {
    next.set(id, {
      ...known,
      description: event.description,
      toolUses: event.usage.tool_uses,
      durationMs: event.usage.duration_ms,
      lastTool: event.last_tool_name ?? known.lastTool,
      summary: event.summary ?? known.summary,
    });
    return next;
  }
  next.set(id, {
    ...known,
    status: event.status,
    summary: event.summary,
    toolUses: event.usage === undefined ? known.toolUses : event.usage.tool_uses,
    durationMs: event.usage === undefined ? known.durationMs : event.usage.duration_ms,
  });
  return next;
}
