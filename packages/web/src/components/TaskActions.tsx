import type { Step, Task } from '../chat.js';

export type TaskControls = {
  onStop: (taskId: string) => void;
  onBackground: (toolUseId: string) => void;
};

// What the owner can do to the task a call started, while it runs. `controls` is null where the daemon does not hold
// the session. A call with no result yet holds up the turn, so its task can still go to the background.
export default function TaskActions({ step, task, controls }: { step: Step; task: Task | undefined; controls: TaskControls | null }) {
  if (controls === null || task === undefined || task.status !== 'running') return null;
  return (
    <span className="task-actions">
      {step.result === null && (
        <button type="button" className="tool-open" onClick={() => controls.onBackground(step.toolUseId!)} title="Keep it running and let Claude continue">
          Background
        </button>
      )}
      <button type="button" className="tool-open" onClick={() => controls.onStop(task.taskId)} title="Stop this task; Claude's turn goes on">
        Stop
      </button>
    </span>
  );
}
