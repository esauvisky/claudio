// background: between turns, with a task such as a shell command or a subagent still running.
export type SessionState = 'stored' | 'running' | 'waiting' | 'background' | 'idle' | 'conflict';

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
  // Only while the first title is being generated, not during later renames.
  naming?: boolean;
  // Set on a session claudio forked from another.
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
  // When it was started, or last resumed. Only while it runs.
  startedAt?: number;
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
  // Only while it runs.
  startedAt?: number;
  lastModified: number;
  agents: AgentSummary[];
};

// `sessionId` is the session it was forked from.
export type CloneOf = { sessionId: string; at: number };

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

// A session whose messages matched a search: GET /api/search/messages. `snippet` is an excerpt of its newest
// matching message, cut so that every second piece is a matched word.
export type MessageMatch = { sessionId: string; snippet: string[] };

// How the sessions list is arranged, kept by the daemon so every paired device shows it the same way.
// POST /api/list-prefs takes a partial change; the result is sent to every connected client as `listPrefs`.
export type ListView = 'status' | 'folders';
export type ListHolder = 'any' | 'daemon' | 'terminal';
export type ListFilters = { favorites: boolean; replies: boolean; holder: ListHolder };
// The Status view's sections, named by what puts a session in them.
export type ListSection = 'needs' | 'working' | 'replies' | 'favorites' | 'recents' | 'others';
export type ListPrefs = {
  // A session ID alone marks a star.
  favorites: (string | { sessionId: string; emoji: string })[];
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
  // A null model, effort or permission mode leaves the one Claude Code loads from its settings.
  | { type: 'create'; cwd: string | null; text: string; attachments: Attachment[]; model: string | null; effort: string | null; permissionMode: string | null }
  | { type: 'prompt'; sessionId: string; text: string; attachments: Attachment[] }
  // Sent when the running turn ends, unless that turn was interrupted.
  | { type: 'enqueue'; sessionId: string; text: string; attachments: Attachment[] }
  | { type: 'dequeue'; sessionId: string; queueId: string }
  | { type: 'openInTerminal'; sessionId: string }
  | { type: 'answer'; sessionId: string; requestId: string; result: AnswerPayload }
  | { type: 'interrupt'; sessionId: string }
  // Ends one running task, such as a shell command, a monitor or a subagent. The turn goes on.
  | { type: 'stopTask'; sessionId: string; taskId: string }
  // Lets a shell command or subagent the turn is waiting on run on in the background. `toolUseId` is the call that started it.
  | { type: 'backgroundTask'; sessionId: string; toolUseId: string }
  | { type: 'continue'; sessionId: string }
  | { type: 'undoAndContinue'; sessionId: string; messageId: string }
  | { type: 'setModel'; sessionId: string; model: string }
  | { type: 'setEffort'; sessionId: string; effort: string }
  | { type: 'setPermissionMode'; sessionId: string; permissionMode: string }
  | { type: 'release'; sessionId: string }
  // Waits for the terminal's turn to end, unless `force`: then the terminal is closed in the middle of its turn,
  // which is the only way out of a turn that waits on a question nobody is at the terminal to answer.
  | { type: 'takeOver'; sessionId: string; force: boolean }
  | { type: 'takeOverCancel'; sessionId: string }
  // Cuts the conversation right before this prompt, ending a turn in progress, and sends the edited prompt in its
  // place. `block` is the index of the prompt's text block in the message's content.
  | { type: 'editPrompt'; sessionId: string; messageId: string; block: number; text: string }
  // As editPrompt, on the last prompt the owner sent: `text` takes the place of its text and its attachments stay.
  // An empty text runs it again as it was.
  | { type: 'retry'; sessionId: string; text: string }
  // Copies the session as it is now into a new one and sends it the text; an empty text with no attachments sends
  // nothing. The original goes on undisturbed. Answered with `sessionCreated` for the fork.
  | { type: 'fork'; sessionId: string; text: string; attachments: Attachment[] }
  // Asks a read-only side question against this session's history without writing to its transcript.
  | { type: 'btw'; sessionId: string; btwId: string; text: string; attachments: Attachment[] }
  | { type: 'btwCancel'; btwId: string }
  // Rewrites the text of one of Claude's replies in the session's transcript, in place.
  | { type: 'editReply'; sessionId: string; messageId: string; block: number; text: string }
  // Streams the rows a subagent appends to its transcript from now on, as `event` messages of the session.
  // `runId` names the workflow run of a workflow's agent, null for one the Agent tool started.
  | { type: 'watchAgent'; sessionId: string; agentId: string; runId: string | null }
  | { type: 'unwatchAgent'; sessionId: string; agentId: string; runId: string | null }
  | { type: 'visibility'; sessionId: string; visible: boolean }
  // The end of the conversation has been on screen for a few seconds (true), or has left it (false).
  | { type: 'reading'; sessionId: string; reading: boolean };

export type DaemonMessage =
  | { type: 'sessionCreated'; sessionId: string }
  | { type: 'event'; sessionId: string; source: 'sdk' | 'terminal'; message: unknown }
  // `toolUseId` is the tool call that waits, which places a question where Claude asked it.
  | { type: 'request'; sessionId: string; requestId: string; toolUseId: string; kind: 'question' | 'permission'; payload: unknown }
  | { type: 'requestResolved'; sessionId: string; requestId: string; status: string }
  | { type: 'sessionState'; sessionId: string; state: SessionState; owner: SessionOwner }
  | { type: 'commands'; sessionId: string; commands: SlashCommand[]; models: ModelInfo[] }
  // null means Claude Code has not reported the value yet: model and permission mode arrive when the first
  // turn starts, and effort is only known once it was set from the web. `modelPending` is true after the
  // model changes until a non-synthetic assistant reply names the actual model the API served.
  | { type: 'settings'; sessionId: string; model: string | null; effort: string | null; permissionMode: string | null; modelPending: boolean }
  | { type: 'queued'; sessionId: string; prompts: QueuedPrompt[] }
  | { type: 'recovery'; sessionId: string; stopped: boolean; undoId: string | null }
  | { type: 'restoredDraft'; sessionId: string; prompt: QueuedPrompt }
  | { type: 'takeOverPending'; sessionId: string }
  | { type: 'takeOverCancelled'; sessionId: string }
  // The session's transcript was rewritten: its history has to be read again.
  | { type: 'rewritten'; sessionId: string }
  // The conversation was cut before a prompt that is being edited: `messages` is all that is left of it.
  | { type: 'cut'; sessionId: string; messages: unknown[] }
  // Streamed output and outcome of a client's /btw side question.
  | { type: 'btwEvent'; sessionId: string; btwId: string; message: unknown }
  | { type: 'btwDone'; sessionId: string; btwId: string }
  | { type: 'btwError'; sessionId: string; btwId: string; message: string }
  // Sent on connecting and after every change, to every client.
  | { type: 'listPrefs'; prefs: ListPrefs }
  | { type: 'error'; message: string };
