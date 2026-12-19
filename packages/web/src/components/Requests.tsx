import { useState } from 'react';
import type { AnswerPayload, DaemonMessage } from '@claudio/protocol';
import { Fields } from './Conversation.js';

export type Request = Extract<DaemonMessage, { type: 'request' }>;

type Question = {
  question: string;
  header: string;
  multiSelect: boolean;
  options: Array<{ label: string; description: string }>;
};

type Permission = {
  toolName: string;
  input: Record<string, unknown>;
  canAlwaysAllow: boolean;
};

type Props = {
  request: Request;
  onAnswer: (result: AnswerPayload) => void;
};

function QuestionCard({ request, onAnswer }: Props) {
  const questions = (request.payload as { questions: Question[] }).questions;
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [written, setWritten] = useState<Record<string, string>>({});

  const pickedFor = (question: Question): string[] => picked[question.question] ?? [];
  const writtenFor = (question: Question): string => written[question.question] ?? '';
  const answerFor = (question: Question): string => writtenFor(question).trim() || pickedFor(question).join(', ');

  const toggle = (question: Question, label: string): void => {
    const current = pickedFor(question);
    const next = !question.multiSelect ? [label] : current.includes(label) ? current.filter((other) => other !== label) : [...current, label];
    setPicked({ ...picked, [question.question]: next });
  };

  const headId = `request-${request.requestId}`;
  const complete = questions.every((question) => answerFor(question).length > 0);

  return (
    <form
      className="request"
      onSubmit={(event) => {
        event.preventDefault();
        onAnswer({
          kind: 'question',
          answers: Object.fromEntries(questions.map((question) => [question.question, answerFor(question)])),
        });
      }}
    >
      {questions.map((question, index) => (
        <fieldset className="question" key={question.question} aria-labelledby={`${headId}-${index}`}>
          {/* Not a legend: a legend is drawn on the fieldset's top edge, across the rule between two questions. */}
          <h2 className="request-title" id={`${headId}-${index}`}>
            {question.question}
          </h2>
          {question.multiSelect && <p className="quiet">Pick any number.</p>}
          {question.options.map((option) => (
            <label className="option" key={option.label}>
              <input
                type={question.multiSelect ? 'checkbox' : 'radio'}
                name={`${request.requestId}:${index}`}
                checked={pickedFor(question).includes(option.label)}
                onChange={() => toggle(question, option.label)}
              />
              <span className="option-label">{option.label}</span>
              <span className="option-desc">{option.description}</span>
            </label>
          ))}
          <input
            className="field"
            value={writtenFor(question)}
            onChange={(event) => setWritten({ ...written, [question.question]: event.target.value })}
            placeholder="Or write your own answer"
            aria-label={`Your own answer to: ${question.question}`}
          />
        </fieldset>
      ))}
      <div className="request-actions">
        <button className="button accent" type="submit" disabled={!complete}>
          Send {questions.length === 1 ? 'answer' : 'answers'}
        </button>
        {!complete && <span className="quiet">{questions.length === 1 ? 'Pick an option or write an answer.' : 'Answer every question to send.'}</span>}
      </div>
    </form>
  );
}

function PermissionCard({ request, onAnswer }: Props) {
  const permission = request.payload as Permission;
  return (
    <section className="request">
      <h2 className="request-title">Claude wants to use {permission.toolName}</h2>
      <Fields args={permission.input} />
      <div className="request-actions">
        <button className="button accent" onClick={() => onAnswer({ kind: 'permission', behavior: 'allow', alwaysAllow: false })}>
          Allow once
        </button>
        {permission.canAlwaysAllow && (
          <button className="button" onClick={() => onAnswer({ kind: 'permission', behavior: 'allow', alwaysAllow: true })}>
            Always allow
          </button>
        )}
        <button className="button" onClick={() => onAnswer({ kind: 'permission', behavior: 'deny', alwaysAllow: false })}>
          Deny
        </button>
      </div>
    </section>
  );
}

export default function RequestCard({ request, onAnswer }: Props) {
  if (request.kind === 'question') return <QuestionCard request={request} onAnswer={onAnswer} />;
  return <PermissionCard request={request} onAnswer={onAnswer} />;
}
