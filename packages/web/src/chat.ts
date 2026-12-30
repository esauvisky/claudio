import { stamp } from './time.js';

export type Picture = { src: string };

// What the owner answered to each question of an AskUserQuestion call, by the question's text.
export type Answers = Record<string, string>;

export type ChatBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'image'; picture: Picture }
  | { type: 'tool_use'; id: string; name: string; args: Record<string, unknown>; input: string; preview: string }
  | { type: 'tool_result'; toolUseId: string; text: string; pictures: Picture[]; isError: boolean; answers?: Answers }
  | { type: 'other'; label: string };

export type MessageOrigin =
  | { kind: 'human' }
  | { kind: 'task-notification' }
  | { kind: 'peer'; from: string; name?: string; body?: string }
  | { kind: 'channel'; server: string };

export type ChatItem = {
  id: string;
  // system: a line about the session that nobody said, such as that it was compacted.
  role: 'user' | 'assistant' | 'system';
  blocks: ChatBlock[];
  origin?: MessageOrigin;
  steering?: boolean;
  at?: number;
  // The model that wrote a reply, as the API reports it: what a requested alias such as "fable" was served by.
  model?: string;
  // The effort a reply was written with. History and terminal rows carry it, the daemon's live stream does not.
  effort?: string;
  // Set on the synthetic assistant message Claude Code emits on the live stream for a local slash command's output.
  localCommand?: boolean;
};

// The model the last reply came from; undefined before the first reply. Claude Code writes its own error rows
// under the model "<synthetic>", which no model wrote.
export function answeringModel(items: ChatItem[]): string | undefined {
  const last = items.findLast((item) => item.model !== undefined && item.model !== '<synthetic>');
  return last === undefined ? undefined : last.model;
}

// The effort the last reply that names one was written with; undefined when none does.
export function answeringEffort(items: ChatItem[]): string | undefined {
  const last = items.findLast((item) => item.effort !== undefined);
  return last === undefined ? undefined : last.effort;
}

type RawBlock = { type: string; [key: string]: unknown };

// The shape shared by SDK messages, stored history and transcript rows.
type RawMessage = {
  type: string;
  uuid: string;
  message: { content: string | RawBlock[]; model?: string };
  timestamp?: string;
  effort?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  isSynthetic?: boolean;
  parent_tool_use_id?: string | null;
  origin?: MessageOrigin;
  isQueuedCommand?: boolean;
  local_command_source?: string;
  // The result of a tool call as Claude Code keeps it, under one name on the live stream and another in a transcript.
  tool_use_result?: unknown;
  toolUseResult?: unknown;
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
  if (name === 'Workflow') {
    const meta = extractWorkflowMeta(args);
    if (meta.name !== null) return meta.name;
    if (meta.description !== null) return meta.description;
  }
  // SendMessage and some MCP tools take an optional one-line summary of the call, written for this row.
  if (typeof args.summary === 'string' && args.summary.trim().length > 0) return args.summary.trim();
  // Bash, Agent and many MCP tools take an optional description of the call, which reads better than its command.
  if (typeof args.description === 'string' && args.description.trim().length > 0) return args.description.trim();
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

// The answers a message carries; undefined on any message that is not the result of a question.
function answersIn(message: RawMessage): Answers | undefined {
  const result = (message.tool_use_result ?? message.toolUseResult) as
    | { questions?: unknown; answers?: Answers; annotations?: Record<string, { notes?: string }> }
    | string
    | null
    | undefined;
  if (typeof result !== 'object' || result === null || result.questions === undefined || result.answers === undefined) return undefined;
  const { answers, annotations } = result;
  return Object.fromEntries(
    Object.entries(answers).map(([question, answer]) => {
      const notes = annotations?.[question]?.notes;
      if (notes === undefined) return [question, answer];
      return [question, answer === '(notes only)' ? notes : `${answer}\n${notes}`];
    }),
  );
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
export function toChatItem(raw: unknown, receivedAt?: number): ChatItem | null {
  const message = raw as RawMessage;
  if (message.type !== 'user' && message.type !== 'assistant') return null;
  if (message.isMeta === true || message.isSidechain === true || message.isSynthetic === true) return null;
  if (typeof message.parent_tool_use_id === 'string') return null;
  const content = message.message.content;
  const answers = answersIn(message);
  const blocks: ChatBlock[] =
    typeof content === 'string'
      ? [{ type: 'text', text: content }]
      : content.map(toBlock).map((block) => (block.type === 'tool_result' && answers !== undefined ? { ...block, answers } : block));
  // Stored transcript rows carry ISO timestamps; live SDK messages carry one once stamped by the daemon (receivedAt covers live arrivals before restart).
  const at = typeof message.timestamp === 'string' ? Date.parse(message.timestamp) : receivedAt;
  const localCommand = typeof message.local_command_source === 'string';
  return {
    id: message.uuid,
    role: message.type,
    blocks,
    origin: message.origin,
    steering: message.isQueuedCommand === true && (message.origin === undefined || message.origin.kind === 'human'),
    at,
    model: message.message.model,
    ...(message.effort !== undefined && { effort: message.effort }),
    ...(localCommand && { localCommand }),
  };
}

type SystemEvent =
  | { subtype: 'compact_boundary'; compact_metadata: { pre_tokens: number; post_tokens?: number } }
  | { subtype: 'permission_denied'; tool_name: string; agent_id?: string; decision_reason?: string; message: string }
  | { subtype: 'model_refusal_fallback'; content: string };

function tokens(count: number): string {
  return count < 1000 ? String(count) : `${Math.round(count / 1000)}k`;
}

// What the conversation says about an event of the session; null for the ones it leaves out.
function systemNote(event: SystemEvent): string | null {
  switch (event.subtype) {
    case 'compact_boundary': {
      const { pre_tokens: before, post_tokens: after } = event.compact_metadata;
      return after === undefined ? `Conversation compacted at ${tokens(before)} tokens` : `Conversation compacted from ${tokens(before)} to ${tokens(after)} tokens`;
    }
    case 'permission_denied': {
      // Only some deciders give a reason; the message is what Claude was told.
      const reason = event.decision_reason === undefined ? event.message : event.decision_reason;
      return `${toolLabel(event.tool_name)} denied automatically${event.agent_id === undefined ? '' : ' in a subagent'}: ${reason}`;
    }
    case 'model_refusal_fallback':
      return event.content;
    default:
      return null;
  }
}

// The line a system event of the live stream puts in the conversation, if it puts one. Transcripts keep these events
// under other names, so this is not for their rows.
export function toSystemItem(raw: unknown): ChatItem | null {
  const label = systemNote(raw as SystemEvent);
  return label === null ? null : { id: (raw as RawMessage).uuid, role: 'system', blocks: [{ type: 'text', text: label }] };
}

// A request to the API failed and is about to be sent again.
export type RetryEvent = { attempt: number; max_retries: number; error_status: number | null; usage_limit?: { resets_at: number } };

export function retryText(retry: RetryEvent, now: number): string {
  if (retry.usage_limit !== undefined) return `Waiting for the usage limit to reset at ${stamp(retry.usage_limit.resets_at * 1000, now)}`;
  const cause = retry.error_status === null ? 'no connection' : `error ${retry.error_status}`;
  return `Retrying, attempt ${retry.attempt} of ${retry.max_retries} (${cause})`;
}

export type RateLimit = { status: 'allowed' | 'allowed_warning' | 'rejected'; resetsAt?: number; rateLimitType?: string; isUsingOverage?: boolean };

const LIMIT_NAMES = new Map([
  ['five_hour', '5-hour'],
  ['seven_day', 'weekly'],
  ['seven_day_opus', 'weekly Opus'],
  ['seven_day_sonnet', 'weekly Sonnet'],
  ['overage', 'extra usage'],
]);

// What to say about the plan's limits; null while there is nothing to warn about, or once the limit has reset.
export function limitText(limit: RateLimit, now: number): string | null {
  if (limit.status === 'allowed') return null;
  if (limit.resetsAt !== undefined && limit.resetsAt * 1000 <= now) return null;
  // Claude Code does not always name the limit, and can name new ones.
  const known = limit.rateLimitType === undefined ? undefined : LIMIT_NAMES.get(limit.rateLimitType);
  const name = known === undefined ? 'usage limit' : `${known} limit`;
  const resets = limit.resetsAt === undefined ? '' : ` It resets at ${stamp(limit.resetsAt * 1000, now)}.`;
  if (limit.status === 'allowed_warning') return `You are close to your ${name}.${resets}`;
  return `You have reached your ${name}${limit.isUsingOverage === true ? ' and are on extra usage' : ''}.${resets}`;
}

// History, the replayed buffer and the live stream overlap, so an item that is already shown is replaced.
// The effort the history gave it stays, since the live stream does not repeat it.
export function upsertItem(items: ChatItem[], item: ChatItem): ChatItem[] {
  const index = items.findIndex((existing) => existing.id === item.id);
  if (index === -1) return [...items, item];
  return items.with(index, { ...item, effort: item.effort === undefined ? items[index]!.effort : item.effort });
}

// Orders stored history and live/replayed items together. Stored items keep their transcript order (negative
// integer places); live items that arrived before a matched stored item (such as replayed local-command rows
// omitted by getSessionMessages) anchor right before that stored item instead of jumping past newer history.
export function orderItems(
  items: ChatItem[],
  storedPlaces: ReadonlyMap<string, number>,
  livePlaces: ReadonlyMap<string, number>,
  writing?: { item: ChatItem; livePlace: number | null },
): ChatItem[] {
  const liveEntries: Array<{ id: string; livePlace: number }> = [];
  for (const item of items) {
    const livePlace = livePlaces.get(item.id);
    if (livePlace !== undefined) liveEntries.push({ id: item.id, livePlace });
  }
  if (writing !== undefined && writing.livePlace !== null) {
    liveEntries.push({ id: writing.item.id, livePlace: writing.livePlace });
  }
  liveEntries.sort((a, b) => a.livePlace - b.livePlace);

  const anchored = new Map<string, number>();
  let unmatched: Array<{ id: string; livePlace: number }> = [];
  for (const entry of liveEntries) {
    const stored = storedPlaces.get(entry.id);
    if (stored === undefined) {
      unmatched.push(entry);
      continue;
    }
    const count = unmatched.length;
    for (let index = 0; index < count; index += 1) {
      anchored.set(unmatched[index]!.id, stored - (count - index) / (count + 1));
    }
    unmatched = [];
  }
  for (const entry of unmatched) anchored.set(entry.id, entry.livePlace);

  const placeOf = (id: string): number => {
    const stored = storedPlaces.get(id);
    if (stored !== undefined) return stored;
    const live = anchored.get(id);
    if (live === undefined) throw new Error(`chat item ${id} has neither a stored nor a live place`);
    return live;
  };

  const placed = items.map((item) => ({ item, place: placeOf(item.id) }));
  if (writing !== undefined) {
    placed.push({
      item: writing.item,
      place: writing.livePlace === null ? Number.POSITIVE_INFINITY : placeOf(writing.item.id),
    });
  }
  placed.sort((a, b) => a.place - b.place);
  return placed.map(({ item }) => item);
}

// One block of the reply Claude is still writing, with its position in that reply.
export type WritingBlock = { index: number; block: ChatBlock };

export type StreamEvent = {
  type: string;
  index?: number;
  message?: { model: string };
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
  // `answers` is set on the result of a question the owner was asked, empty when none came in time.
  result: { text: string; pictures: Picture[]; isError: boolean; answers?: Answers } | null;
  // When a tool was called. Absent on other steps, and while the call is still being written.
  startedAt?: number;
};

// The conversation as it is read: what the user said, what Claude said, and the work in between as one run.
// An attachment of the user's message: the name it goes by, and the image itself when it is one.
export type SaidAttachment = { name: string; picture: Picture | null };

type Prompt = { key: string; text: string; attachments: SaidAttachment[]; at?: number };

export type Segment =
  | ({ kind: 'said' } & Prompt)
  | ({ kind: 'steer' } & Prompt)
  // `interim` is set on what Claude said on the way: it went on to call a tool after it. `newest` is set on all it said
  // since, which can be several blocks with thinking between them: the answer, once the turn is over.
  | { kind: 'reply'; key: string; text: string; interim: boolean; newest: boolean; at?: number }
  | { kind: 'note'; key: string; label: string }
  // `at` is when the run last moved: its latest call or result.
  | { kind: 'work'; key: string; steps: Step[]; at?: number }
  // An AskUserQuestion call, which stands where it was made and splits the work around it.
  | { kind: 'question'; key: string; step: Step; at?: number };

export function stepsOf(segment: Segment): Step[] {
  if (segment.kind === 'work') return segment.steps;
  return segment.kind === 'question' ? [segment.step] : [];
}

function xmlTag(text: string, tag: string): string | null {
  const open = `<${tag}>`;
  const start = text.indexOf(open);
  if (start === -1) return null;
  const end = text.indexOf(`</${tag}>`, start + open.length);
  if (end === -1) return null;
  return text.slice(start + open.length, end).trim();
}

function firstLine(text: string): string {
  const trimmed = text.trim();
  const newline = trimmed.indexOf('\n');
  return newline === -1 ? trimmed : trimmed.slice(0, newline);
}

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
}

function taskNotificationStep(key: string, text: string): Step {
  const summary = xmlTag(text, 'summary');
  if (summary === null) {
    return {
      key,
      kind: 'tool',
      toolUseId: null,
      tool: 'Task',
      name: 'Task',
      preview: firstLine(text),
      args: {},
      input: '',
      result: { text: text.trim(), pictures: [], isError: false },
    };
  }
  const status = xmlTag(text, 'status');
  const output = xmlTag(text, 'output-file');
  const resultStart = text.indexOf('<result>');
  const resultEnd = text.lastIndexOf('</result>');
  const resultText =
    resultStart !== -1 && resultEnd > resultStart ? text.slice(resultStart + '<result>'.length, resultEnd).trim() : '';
  const args: Record<string, unknown> = {};
  if (status !== null && status !== 'completed') args.status = status;
  if (output !== null) args.output = output;
  return {
    key,
    kind: 'tool',
    toolUseId: null,
    tool: 'Task',
    name: 'Task',
    preview: summary,
    args,
    input: '',
    result: { text: resultText, pictures: [], isError: status === 'failed' },
  };
}

// `folder` is the session's working directory when it is known; paths under it are shown relative to it.
export function toSegments(items: ChatItem[], folder: string | null): Segment[] {
  const prefix = folder === null || folder.length === 0 ? null : `${folder}/`;
  const segments: Segment[] = [];
  const stepsById = new Map<string, Step>();
  // The run or question each tool call is in, so its result moves that one's time.
  const holderById = new Map<string, Extract<Segment, { kind: 'work' | 'question' }>>();
  // The replies since Claude was last prompted or last called a tool. A task notification or a peer's message prompts
  // it too, so the answer it had finished before one stays an answer.
  let openReplies: Array<Extract<Segment, { kind: 'reply' }>> = [];
  const markInterim = (): void => {
    for (const reply of openReplies) reply.interim = true;
    openReplies = [];
  };

  const addStep = (step: Step, at: number | undefined): Extract<Segment, { kind: 'work' }> => {
    let work = segments.at(-1);
    if (work === undefined || work.kind !== 'work') {
      work = { kind: 'work', key: step.key, steps: [] };
      segments.push(work);
    }
    work.steps.push(step);
    if (at !== undefined) work.at = at;
    return work;
  };

  for (const item of items) {
    // The user's message the attachments of this item go into. The daemon writes them after its text, each
    // under the token the composer wrote for it, an image's token right before the image.
    let said: Prompt | null = null;
    const saidFor = (key: string, text = ''): Prompt => {
      if (said !== null && text.length === 0) return said;
      const prompt = { kind: item.steering ? 'steer' : 'said', key, text, attachments: [], at: item.at } satisfies Segment;
      segments.push(prompt);
      said = prompt;
      return prompt;
    };
    if (item.steering) markInterim();
    item.blocks.forEach((block, index) => {
      const key = `${item.id}:${index}`;
      switch (block.type) {
        case 'text': {
          if (item.role !== 'user') {
            if (item.role === 'system' || item.localCommand === true) {
              const clean = stripAnsi(block.text).trim();
              if (clean.length > 0) segments.push({ kind: 'note', key, label: clean });
              return;
            }
            const reply: Extract<Segment, { kind: 'reply' }> = { kind: 'reply', key, text: block.text, interim: false, newest: false, at: item.at };
            segments.push(reply);
            openReplies.push(reply);
            return;
          }
          // Claude Code's own mark of a stopped turn: what Claude had said by then is no answer.
          if (block.text.startsWith('[Request interrupted by user')) {
            markInterim();
            segments.push({ kind: 'note', key, label: 'Interrupted' });
            return;
          }
          openReplies = [];
          if (item.origin !== undefined && item.origin.kind === 'task-notification') {
            addStep(taskNotificationStep(key, block.text), item.at);
            return;
          }
          if (item.origin !== undefined && item.origin.kind === 'peer') {
            // name and body are absent on messages from older senders or non-envelope wires.
            const sender = item.origin.name ?? item.origin.from;
            const body = item.origin.body ?? block.text;
            addStep({
              key,
              kind: 'tool',
              toolUseId: null,
              tool: 'Message',
              name: 'Message',
              preview: `${sender}: ${firstLine(body)}`,
              args: { from: sender },
              input: '',
              result: { text: body, pictures: [], isError: false },
            }, item.at);
            return;
          }
          if (item.origin !== undefined && item.origin.kind === 'channel') {
            addStep({
              key,
              kind: 'tool',
              toolUseId: null,
              tool: 'Channel',
              name: 'Channel',
              preview: `${item.origin.server}: ${firstLine(block.text)}`,
              args: { server: item.origin.server },
              input: '',
              result: { text: block.text, pictures: [], isError: false },
            }, item.at);
            return;
          }
          const localTag = block.text.startsWith('<local-command-stdout>')
            ? 'local-command-stdout'
            : block.text.startsWith('<local-command-stderr>')
              ? 'local-command-stderr'
              : null;
          if (localTag !== null) {
            const output = xmlTag(block.text, localTag);
            if (output !== null) {
              const clean = stripAnsi(output);
              if (clean.length > 0) segments.push({ kind: 'note', key, label: clean });
              return;
            }
          }
          if (block.text.startsWith('<command-name>') || block.text.startsWith('<command-message>')) {
            const command = xmlTag(block.text, 'command-name');
            if (command !== null) {
              const args = xmlTag(block.text, 'command-args');
              const text = args !== null && args.length > 0 ? `${command} ${args}` : command;
              saidFor(key, text);
              return;
            }
          }
          // A file's label carries its path for Claude; the owner knows the file by its name.
          const label = /^(?:(\[Image #\d+\])$|\[File #\d+: (.+)\] \/)/.exec(block.text);
          if (label !== null) {
            saidFor(key).attachments.push({ name: label[1] ?? label[2]!, picture: null });
            return;
          }
          saidFor(key, block.text);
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
            addStep({ key, kind: 'thinking', toolUseId: null, tool: 'Thinking', name: 'Thinking', preview: '', args: {}, input: block.text, result: null }, item.at);
          }
          return;
        case 'tool_use': {
          markInterim();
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
            startedAt: item.at,
          };
          stepsById.set(block.id, step);
          if (block.name === 'AskUserQuestion') {
            const question: Extract<Segment, { kind: 'question' }> = { kind: 'question', key, step, at: item.at };
            segments.push(question);
            holderById.set(block.id, question);
            return;
          }
          holderById.set(block.id, addStep(step, item.at));
          return;
        }
        case 'tool_result': {
          const result = { text: block.text, pictures: block.pictures, isError: block.isError, answers: block.answers };
          const step = stepsById.get(block.toolUseId);
          // The call is missing when a client joins mid-turn and the replay starts after it.
          if (step === undefined) {
            addStep({ key, kind: 'tool', toolUseId: block.toolUseId, tool: '', name: 'Tool result', preview: '', args: {}, input: '', result }, item.at);
            return;
          }
          step.result = result;
          if (item.at !== undefined) holderById.get(block.toolUseId)!.at = item.at;
          return;
        }
        case 'other':
          segments.push({ kind: 'note', key, label: `[${block.label}]` });
      }
    });
  }
  for (const reply of openReplies) reply.newest = true;
  return segments;
}

// The subagent a step started or writes to: the agent the Agent tool's answer names, or the one SendMessage
// addresses by id. Null for any other step, for an Agent call that has not answered yet, and for an agent
// SendMessage addresses by name.
export function agentOf(step: Step): string | null {
  if ((step.tool === 'Agent' || step.tool === 'Task') && step.result !== null) {
    const match = /agentId: (a[0-9a-f]+)/.exec(step.result.text);
    return match === null ? null : match[1]!;
  }
  if (step.tool === 'SendMessage' && typeof step.args.to === 'string' && /^a[0-9a-f]{16}$/.test(step.args.to)) return step.args.to;
  return null;
}

// The steps since the user last spoke: the work of the turn in progress, or of the last one.
export function currentTurnSteps(segments: Segment[]): Step[] {
  const lastSaid = segments.findLastIndex((segment) => segment.kind === 'said');
  return segments.slice(lastSaid + 1).flatMap(stepsOf);
}

export type WorkflowPhase = {
  index?: number;
  title: string;
  detail?: string;
};

export type WorkflowAgentProgress = {
  index: number;
  label: string;
  phaseIndex?: number;
  phaseTitle?: string;
  agentId?: string;
  model?: string;
  state: 'queued' | 'running' | 'done' | 'failed';
  startedAt?: number;
  durationMs?: number;
  tokens?: number;
  toolCalls?: number;
  lastToolName?: string;
  lastToolSummary?: string;
  promptPreview?: string;
  resultPreview?: string;
  error?: string;
  hasTranscript?: boolean;
};

export type WorkflowRunData = {
  runId: string;
  workflowName: string | null;
  summary: string | null;
  status: string;
  durationMs: number | null;
  startTime: number | null;
  totalTokens: number | null;
  totalToolCalls: number | null;
  phases: WorkflowPhase[];
  agents: WorkflowAgentProgress[];
  result?: unknown;
  script?: string;
};

export function extractWorkflowRunId(resultText: string): string | null {
  const match = /Run ID:\s*(wf_[A-Za-z0-9-]+)/.exec(resultText);
  return match === null ? null : match[1]!;
}

export function extractWorkflowMeta(args: Record<string, unknown>): { name: string | null; description: string | null } {
  const directName = typeof args.name === 'string' && args.name.trim().length > 0 ? args.name.trim() : null;
  const script = typeof args.script === 'string' ? args.script : '';
  const nameMatch = /\bname\s*:\s*['"]([^'"]+)['"]/.exec(script);
  const descMatch = /\bdescription\s*:\s*['"]([^'"]+)['"]/.exec(script);
  return {
    name: directName ?? (nameMatch === null ? null : nameMatch[1]!),
    description: descMatch === null ? null : descMatch[1]!,
  };
}

// A prompt starts a turn. Steering belongs to its work, even when it arrives between two tool calls.
export type TurnGroup = {
  key: string;
  startedAt?: number;
  endedAt?: number;
  durationMs?: number;
  segments: Segment[];
};

export function groupTurns(segments: Segment[]): TurnGroup[] {
  const groups: TurnGroup[] = [];

  for (const segment of segments) {
    if (segment.kind === 'said') {
      groups.push({
        key: segment.key,
        startedAt: segment.at,
        endedAt: segment.at,
        segments: [segment],
      });
      continue;
    }
    let current = groups.at(-1);
    if (current === undefined) {
      current = {
        key: segment.key,
        startedAt: segment.kind === 'reply' ? segment.at : undefined,
        endedAt: segment.kind === 'reply' ? segment.at : undefined,
        segments: [],
      };
      groups.push(current);
    }
    current.segments.push(segment);
    if (segment.kind !== 'note' && segment.at !== undefined) {
      if (current.startedAt === undefined) current.startedAt = segment.at;
      // A call's result can arrive after text that follows the call.
      current.endedAt = current.endedAt === undefined ? segment.at : Math.max(current.endedAt, segment.at);
    }
  }

  for (const group of groups) {
    if (group.startedAt !== undefined && group.endedAt !== undefined && group.endedAt > group.startedAt) {
      group.durationMs = group.endedAt - group.startedAt;
    }
  }
  return groups;
}

type Reply = Extract<Segment, { kind: 'reply' }>;

type Asked = Extract<Segment, { kind: 'question' }>;

// The way to an answer, folded: the steps, what Claude said between them and what it asked, in the order they came.
export type Trail = {
  kind: 'trail';
  key: string;
  parts: Array<{ kind: 'step'; step: Step } | { kind: 'said'; reply: Reply } | { kind: 'asked'; question: Asked }>;
};

// Only an answer folds the work between the owner's messages. While `working`, the latest reply may still be
// interim. `settled` keeps a previous answer in place when a background task sets Claude to work again.
export function foldTrails(turns: TurnGroup[], working: boolean, settled: ReadonlySet<string>): Array<Array<Segment | Trail>> {
  const answer = turns
    .flatMap((turn) => turn.segments)
    .findLastIndex((segment) => segment.kind === 'reply' && !segment.interim && (!working || !segment.newest || settled.has(segment.key)));
  let index = 0;
  return turns.map((turn) => {
    const shown: Array<Segment | Trail> = [];
    for (const segment of turn.segments) {
      const before = index < answer;
      index += 1;
      if (!before || segment.kind === 'said' || segment.kind === 'steer' || segment.kind === 'note' || (segment.kind === 'reply' && !segment.interim)) {
        shown.push(segment);
        continue;
      }
      let trail = shown.at(-1);
      if (trail === undefined || trail.kind !== 'trail') {
        trail = { kind: 'trail', key: `trail:${segment.key}`, parts: [] };
        shown.push(trail);
      }
      if (segment.kind === 'reply') trail.parts.push({ kind: 'said', reply: segment });
      else if (segment.kind === 'question') trail.parts.push({ kind: 'asked', question: segment });
      else trail.parts.push(...segment.steps.map((step) => ({ kind: 'step' as const, step })));
    }
    return shown;
  });
}

// The turns that can be folded to their prompt line, by key, each with how much it holds: a fold lasts until its turn
// gets more. A turn still going is left out, so what Claude is doing cannot be folded away: the last one, one with a
// call that has not answered, and one a reply is being written into, which can be above a prompt sent mid-stream.
export function foldableTurns(turns: TurnGroup[], working: boolean): Map<string, number> {
  const foldable = new Map<string, number>();
  turns.forEach((turn, index) => {
    if (turn.segments[0]!.kind !== 'said') return;
    const steps = turn.segments.flatMap(stepsOf);
    const going =
      working &&
      (index === turns.length - 1 ||
        steps.some((step) => step.kind !== 'thinking' && step.result === null) ||
        [...turn.segments, ...steps].some((part) => part.key.startsWith('writing:')));
    if (!going) foldable.set(turn.key, turn.segments.length + steps.length);
  });
  return foldable;
}

// A task a tool call started, such as a subagent or a background command, as the SDK reports its progress.
export type Task = {
  taskId: string;
  description: string;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  toolUses: number;
  durationMs: number;
  lastTool: string | null;
  // The model's one-line account of what the task is doing, or once it ends, of what it did.
  summary: string | null;
  workflowName?: string;
  workflowPhases?: WorkflowPhase[];
  workflowAgents?: WorkflowAgentProgress[];
};

type RawWorkflowProgressRow = {
  type?: string;
  index?: number;
  title?: string;
  detail?: string;
  label?: string;
  phaseIndex?: number;
  phaseTitle?: string;
  agentId?: string;
  model?: string;
  state?: string;
  startedAt?: number;
  durationMs?: number;
  tokens?: number;
  toolCalls?: number;
  lastToolName?: string;
  lastToolSummary?: string;
  promptPreview?: string;
  resultPreview?: string;
  error?: string;
};

type TaskEvent =
  | { subtype: 'task_started'; task_id: string; tool_use_id?: string; description: string; task_type?: string; workflow_name?: string }
  | {
      subtype: 'task_progress';
      task_id: string;
      tool_use_id?: string;
      description: string;
      usage: { tool_uses: number; duration_ms: number };
      last_tool_name?: string;
      summary?: string;
      workflow_progress?: RawWorkflowProgressRow[];
    }
  | {
      subtype: 'task_notification';
      task_id: string;
      tool_use_id?: string;
      status: 'completed' | 'failed' | 'stopped';
      summary: string;
      usage?: { tool_uses: number; duration_ms: number };
    };

const TASK_EVENTS = ['task_started', 'task_progress', 'task_notification'];

export function isTaskEvent(raw: { type: string; subtype?: string }): boolean {
  return raw.type === 'system' && TASK_EVENTS.includes(raw.subtype!);
}

function parseWorkflowProgress(rows: RawWorkflowProgressRow[]): { phases: WorkflowPhase[]; agents: WorkflowAgentProgress[] } {
  const phases: WorkflowPhase[] = [];
  const agents: WorkflowAgentProgress[] = [];
  for (const row of rows) {
    if (row.type === 'workflow_phase' && typeof row.title === 'string') {
      phases.push({ index: row.index ?? phases.length + 1, title: row.title, detail: row.detail });
    } else if (row.type === 'workflow_agent' && typeof row.index === 'number' && typeof row.label === 'string') {
      let state: WorkflowAgentProgress['state'];
      if (row.state === 'error' || row.state === 'failed') state = 'failed';
      else if (row.state === 'done' || row.state === 'completed') state = 'done';
      else if (row.startedAt !== undefined || row.state === 'running' || row.state === 'progress') state = 'running';
      else state = 'queued';
      agents.push({
        index: row.index,
        label: row.label,
        phaseIndex: row.phaseIndex,
        phaseTitle: row.phaseTitle,
        agentId: row.agentId,
        model: row.model,
        state,
        startedAt: row.startedAt,
        durationMs: row.durationMs,
        tokens: row.tokens,
        toolCalls: row.toolCalls,
        lastToolName: row.lastToolName,
        lastToolSummary: row.lastToolSummary,
        promptPreview: row.promptPreview,
        resultPreview: row.resultPreview,
        error: row.error,
        hasTranscript: row.agentId !== undefined,
      });
    }
  }
  return { phases, agents };
}

// Folds one task event into the tasks, keyed by the tool call that started each. A task no tool call
// started has nowhere to show, so it is left out.
export function applyTaskEvent(tasks: Map<string, Task>, raw: unknown): Map<string, Task> {
  const event = raw as TaskEvent;
  if (event.tool_use_id === undefined) return tasks;
  const id = event.tool_use_id;
  const next = new Map(tasks);
  if (event.subtype === 'task_started') {
    next.set(id, {
      taskId: event.task_id,
      description: event.description,
      status: 'running',
      toolUses: 0,
      durationMs: 0,
      lastTool: null,
      summary: null,
      workflowName: event.workflow_name,
    });
    return next;
  }
  // A client that joined after the task started has missed its start event.
  const known = tasks.get(id) ?? { taskId: event.task_id, description: '', status: 'running', toolUses: 0, durationMs: 0, lastTool: null, summary: null };
  if (event.subtype === 'task_progress') {
    const parsed = Array.isArray(event.workflow_progress) ? parseWorkflowProgress(event.workflow_progress) : null;
    next.set(id, {
      ...known,
      description: event.description,
      toolUses: event.usage.tool_uses,
      durationMs: event.usage.duration_ms,
      lastTool: event.last_tool_name ?? known.lastTool,
      summary: event.summary ?? known.summary,
      workflowPhases: parsed !== null && parsed.phases.length > 0 ? parsed.phases : known.workflowPhases,
      workflowAgents: parsed !== null && parsed.agents.length > 0 ? parsed.agents : known.workflowAgents,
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
