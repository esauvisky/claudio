import type { SessionOwner, SessionState } from '@claudio/protocol';

const STATE_LABEL: Record<SessionState, string> = {
  stored: 'stored',
  running: 'running',
  waiting: 'needs you',
  idle: 'idle',
  conflict: 'conflict',
};

export default function StateBadge({ state, owner }: { state: SessionState; owner: SessionOwner }) {
  return (
    <span className="badges">
      {owner === 'terminal' && <span className="badge terminal">terminal</span>}
      <span className={`badge ${state}`}>{STATE_LABEL[state]}</span>
    </span>
  );
}
