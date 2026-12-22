export type SessionState = 'stored' | 'running' | 'waiting' | 'idle' | 'conflict';

export type SessionOwner = 'none' | 'daemon' | 'terminal';

// The tool call a running session made last in its current turn, and its first string argument.
export type SessionActivity = { tool: string; target: string };

export type PendingRequest = Extract<DaemonMessage, { type: 'request' }>;

export type SessionSummary = {
  sessionId: string;
  title: string;
  cwd: string;
  lastModified: number;
  state: SessionState;
  owner: SessionOwner;
  name?: string;
  gitBranch?: string;
  // What a session the daemon holds is waiting on the user for: the question's text or the tool that needs permission.
  waitingFor?: string;
  // The oldest request a session the daemon holds is waiting on, so it can be answered from the list.
  request?: PendingRequest;
  // Set while a session is running or waiting, read from the end of its transcript. Absent when the turn
  // started further back than the part of the transcript that is read, or has made no tool call yet.
  activity?: SessionActivity;
  turnStartedAt?: number;
  // True when the session finished a turn after it was last on a screen, on any paired device. Like the
  // fields above, the server adds it to the catalog's summary.
  unread?: boolean;
  // A name the naming model gave the session; absent until it has been named.
  autoTitle?: string;
  // Set on a session claudio cloned from another when a prompt of that one was edited.
  cloneOf?: CloneOf;
  // The subagents and workflow runs that are running, or were touched since the session's last prompt. Absent
  // when the session never started one.
  agents?: AgentSummary[];
  workflows?: WorkflowSummary[];
};

// A subagent: one the Agent tool started, or one agent of a workflow run.
export type AgentSummary = {
  agentId: string;
  label: string;
  // The kind of agent the Agent tool asked for; absent for a workflow's agents.
  agentType?: string;
  // Absent when Claude Code did not record it.
  model?: string;
  running: boolean;
  lastModified: number;
  // The Agent tool call that started it. Absent for a workflow's agents, and on transcripts from Claude Code
  // versions that did not record it.
  toolUseId?: string;
};

export type WorkflowSummary = {
  runId: string;
  // Absent until the run has finished and written its summary.
  name?: string;
  running: boolean;
  lastModified: number;
  agents: AgentSummary[];
};

// `messageId` is the parent's prompt that was edited, `promptId` the clone's prompt that replaced it.
export type CloneOf = { sessionId: string; messageId: string; promptId: string; at: number };

// Settings kept by the daemon, so they apply on every paired device. GET and POST /api/settings.
export type DaemonSettings = {
  // The model that names sessions, one of GET /api/models; null while naming is off.
  namingModel: string | null;
  lastNamingRun: number | null;
  // The reason the last naming call failed, until a later call succeeds.
  lastNamingError: string | null;
  // The model Deep search asks, one of GET /api/models; null while Deep search is off.
  searchModel: string | null;
};

// How the sessions list is arranged, kept by the daemon so every paired device shows it the same way.
// POST /api/list-prefs takes a partial change; the result is sent to every connected client as `listPrefs`.
export type ListView = 'status' | 'folders';
export type ListHolder = 'any' | 'daemon' | 'terminal';
export type ListFilters = { favorites: boolean; replies: boolean; holder: ListHolder };
// The Status view's sections, named by what puts a session in them.
export type ListSection = 'needs' | 'working' | 'replies' | 'favorites' | 'recents' | 'others';
export type ListPrefs = {
  favorites: string[];
  view: ListView;
  filters: ListFilters;
  collapsed: ListSection[];
  // Folders opened or closed by hand, by cwd. A folder not in here opens when it holds the open session.
  folders: Record<string, boolean>;
};

export type QueuedPrompt ={ id: string; text: string; attachments: Attachment[] };

// `number` is the n of the `[Image #n]` or `[File #n: name]` token the composer wrote into the message for it.
export type Attachment =
  | { kind: 'image'; number: number; path: string; mediaType: string }
  | { kind: 'file'; number: number; path: string; name: string };

export type AnswerPayload =
  | { kind: 'question'; answers: Record<string, string> }
  | { kind: 'permission'; behavior: 'allow' | 'deny'; alwaysAllow: boolean };

export type SlashCommand = {
  name: string;
  description: string;
  argumentHint: string;
  aliases?: string[];
};

export type ModelInfo = {
  value: string;
  displayName: string;
  // The model id an alias such as "opus" stands for, when Claude Code reports it.
  resolvedModel?: string;
};

export type ClientMessage =
  | { type: 'watch'; sessionId: string }
  | { type: 'open'; sessionId: string }
  // Starts a session with its first prompt. cwd is null when no folder was picked: the session then works in the home folder.
  | { type: 'create'; cwd: string | null; text: string; attachments: Attachment[]; permissionMode: string | null }
  | { type: 'prompt'; sessionId: string; text: string; attachments: Attachment[] }
  // Sent when the running turn ends, unless that turn was interrupted.
  | { type: 'enqueue'; sessionId: string; text: string; attachments: Attachment[] }
  | { type: 'dequeue'; sessionId: string; queueId: string }
  | { type: 'openInTerminal'; sessionId: string }
  | { type: 'answer'; sessionId: string; requestId: string; result: AnswerPayload }
  | { type: 'interrupt'; sessionId: string }
  | { type: 'setModel'; sessionId: string; model: string }
  | { type: 'setEffort'; sessionId: string; effort: string }
  | { type: 'setPermissionMode'; sessionId: string; permissionMode: string }
  | { type: 'release'; sessionId: string }
  // Waits for the terminal's turn to end, unless `force`: then the terminal is closed in the middle of its turn,
  // which is the only way out of a turn that waits on a question nobody is at the terminal to answer.
  | { type: 'takeOver'; sessionId: string; force: boolean }
  | { type: 'takeOverCancel'; sessionId: string }
  // Clones the session up to the message before this prompt and sends the edited prompt in the clone; the
  // original keeps its history. `block` is the index of the prompt's text block in the message's content.
  // Answered with `sessionCreated` for the clone.
  | { type: 'editPrompt'; sessionId: string; messageId: string; block: number; text: string }
  // Rewrites the text of one of Claude's replies in the session's transcript, in place.
  | { type: 'editReply'; sessionId: string; messageId: string; block: number; text: string }
  // Streams the rows a subagent appends to its transcript from now on, as `event` messages of the session.
  // `runId` names the workflow run of a workflow's agent, null for one the Agent tool started.
  | { type: 'watchAgent'; sessionId: string; agentId: string; runId: string | null }
  | { type: 'unwatchAgent'; sessionId: string; agentId: string; runId: string | null }
  // Stops the subagent the Agent tool call started, in a session the daemon holds.
  | { type: 'stopAgent'; sessionId: string; toolUseId: string }
  // Asks the session to pass the text on to its subagent with SendMessage: sent now between turns, queued during one.
  | { type: 'messageAgent'; sessionId: string; agentId: string; text: string }
  | { type: 'visibility'; sessionId: string; visible: boolean }
  // The end of the conversation has been on screen for a few seconds (true), or has left it (false).
  | { type: 'reading'; sessionId: string; reading: boolean };

export type DaemonMessage =
  | { type: 'sessionCreated'; sessionId: string }
  | { type: 'event'; sessionId: string; source: 'sdk' | 'terminal'; message: unknown }
  | { type: 'request'; sessionId: string; requestId: string; kind: 'question' | 'permission'; payload: unknown }
  | { type: 'requestResolved'; sessionId: string; requestId: string; status: string }
  | { type: 'sessionState'; sessionId: string; state: SessionState; owner: SessionOwner }
  | { type: 'commands'; sessionId: string; commands: SlashCommand[]; models: ModelInfo[] }
  // null means Claude Code has not reported the value yet: model and permission mode arrive when the first
  // turn starts, and effort is only known once it was set from the web.
  | { type: 'settings'; sessionId: string; model: string | null; effort: string | null; permissionMode: string | null }
  | { type: 'queued'; sessionId: string; prompts: QueuedPrompt[] }
  | { type: 'takeOverPending'; sessionId: string }
  | { type: 'takeOverCancelled'; sessionId: string }
  // The session's transcript was rewritten: its history has to be read again.
  | { type: 'rewritten'; sessionId: string }
  // Sent on connecting and after every change, to every client.
  | { type: 'listPrefs'; prefs: ListPrefs }
  | { type: 'error'; message: string };
