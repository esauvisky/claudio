export type SessionState = 'stored' | 'running' | 'waiting' | 'idle' | 'conflict';

export type SessionOwner = 'none' | 'daemon' | 'terminal';

export type SessionSummary = {
  sessionId: string;
  title: string;
  cwd: string;
  lastModified: number;
  state: SessionState;
  owner: SessionOwner;
  name?: string;
  gitBranch?: string;
};

export type Attachment =
  | { kind: 'image'; path: string; mediaType: string }
  | { kind: 'file'; path: string; name: string };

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
};

export type ClientMessage =
  | { type: 'watch'; sessionId: string }
  | { type: 'open'; sessionId: string }
  | { type: 'create'; cwd: string }
  | { type: 'prompt'; sessionId: string; text: string; attachments: Attachment[] }
  | { type: 'answer'; sessionId: string; requestId: string; result: AnswerPayload }
  | { type: 'interrupt'; sessionId: string }
  | { type: 'setModel'; sessionId: string; model: string }
  | { type: 'setEffort'; sessionId: string; effort: string }
  | { type: 'setPermissionMode'; sessionId: string; permissionMode: string }
  | { type: 'release'; sessionId: string }
  | { type: 'takeOver'; sessionId: string }
  | { type: 'takeOverCancel'; sessionId: string }
  | { type: 'visibility'; sessionId: string; visible: boolean };

export type DaemonMessage =
  | { type: 'sessionCreated'; sessionId: string }
  | { type: 'event'; sessionId: string; source: 'sdk' | 'terminal'; message: unknown }
  | { type: 'request'; sessionId: string; requestId: string; kind: 'question' | 'permission'; payload: unknown }
  | { type: 'requestResolved'; sessionId: string; requestId: string; status: string }
  | { type: 'sessionState'; sessionId: string; state: SessionState; owner: SessionOwner }
  | { type: 'commands'; sessionId: string; commands: SlashCommand[]; models: ModelInfo[] }
  | { type: 'takeOverPending'; sessionId: string }
  | { type: 'takeOverCancelled'; sessionId: string }
  | { type: 'error'; message: string };
