import { useEffect, useState } from 'react';
import type { AnswerPayload, DaemonMessage } from '@claudio/protocol';
import { Fields, Markdown, type OpenImage, optionHtml } from './Conversation.js';

export type Request = Extract<DaemonMessage, { type: 'request' }>;

export type Question = {
  question: string;
  header: string;
  multiSelect: boolean;
  // A preview is a plain-text sketch Claude can attach to the options of a single-choice question.
  options: Array<{ label: string; description: string; preview?: string }>;
};

type Permission = {
  toolName: string;
  input: Record<string, unknown>;
  canAlwaysAllow: boolean;
};

type PermissionProps = {
  request: Request;
  onAnswer: (result: AnswerPayload) => void;
};

type Props = PermissionProps & {
  onOpenImage: OpenImage;
  onError: (message: string) => void;
};

// Each record is keyed by the question's text.
type Answers = {
  picked: Record<string, string[]>;
  written: Record<string, string>;
  // Whether "your own answer" is chosen: the only choice of a single-choice question, one more of a multiple-choice one.
  own: Record<string, boolean>;
};

const answersKey = (sessionId: string): string => `claudio.answers.${sessionId}`;

// The unsent answers to a session's questions, by request id, kept on this device until the turn that asked ends.
function savedAnswers(sessionId: string): Record<string, Answers> {
  const stored = localStorage.getItem(answersKey(sessionId));
  return stored === null ? {} : (JSON.parse(stored) as Record<string, Answers>);
}

export function dropAnswers(sessionId: string): void {
  localStorage.removeItem(answersKey(sessionId));
}

function QuestionCard({ request, onAnswer, onOpenImage, onError }: Props) {
  const { sessionId, requestId } = request;
  const questions = (request.payload as { questions: Question[] }).questions;
  // Nothing is saved the first time a question is shown.
  const [saved] = useState((): Answers => savedAnswers(sessionId)[requestId] ?? { picked: {}, written: {}, own: {} });
  const [picked, setPicked] = useState(saved.picked);
  const [written, setWritten] = useState(saved.written);
  const [own, setOwn] = useState(saved.own);

  useEffect(() => {
    const answers: Answers = { picked, written, own };
    localStorage.setItem(answersKey(sessionId), JSON.stringify({ ...savedAnswers(sessionId), [requestId]: answers }));
  }, [sessionId, requestId, picked, written, own]);

  const pickedFor = (question: Question): string[] => picked[question.question] ?? [];
  const writtenFor = (question: Question): string => written[question.question] ?? '';
  const ownFor = (question: Question): boolean => own[question.question] ?? false;
  const answerFor = (question: Question): string => {
    const text = writtenFor(question).trim();
    return [...pickedFor(question), ...(ownFor(question) && text.length > 0 ? [text] : [])].join(', ');
  };

  const toggle = (question: Question, label: string): void => {
    const current = pickedFor(question);
    if (!question.multiSelect) {
      setPicked({ ...picked, [question.question]: [label] });
      setOwn({ ...own, [question.question]: false });
      return;
    }
    setPicked({ ...picked, [question.question]: current.includes(label) ? current.filter((other) => other !== label) : [...current, label] });
  };

  const chooseOwn = (question: Question, chosen: boolean): void => {
    setOwn({ ...own, [question.question]: chosen });
    // One answer only: choosing your own drops the option picked before.
    if (chosen && !question.multiSelect) setPicked({ ...picked, [question.question]: [] });
  };

  // Nothing picked yet, or an answer of your own: the first option's.
  const previewedFor = (question: Question): string => pickedFor(question)[0] ?? question.options[0]!.label;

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
        <fieldset
          className="question"
          key={question.question}
          aria-labelledby={`${headId}-${index}`}
          aria-describedby={`${headId}-${index}-text`}
        >
          {/* Not a legend: a legend is drawn on the fieldset's top edge, across the rule between two questions. */}
          <h2 className="request-title" id={`${headId}-${index}`}>
            {question.header}
          </h2>
          <div className="question-text" id={`${headId}-${index}-text`}>
            <Markdown text={question.question} question sessionId={sessionId} onOpenImage={onOpenImage} onError={onError} />
          </div>
          {question.multiSelect && <p className="quiet">Pick any number.</p>}
          <div className="options">
            {question.options.map((option) => (
              <label className="option" key={option.label}>
                <input
                  type={question.multiSelect ? 'checkbox' : 'radio'}
                  name={`${request.requestId}:${index}`}
                  checked={pickedFor(question).includes(option.label)}
                  onChange={() => toggle(question, option.label)}
                />
                <span className="option-label" dangerouslySetInnerHTML={{ __html: optionHtml(option.label) }} />
                <span className="option-desc" dangerouslySetInnerHTML={{ __html: optionHtml(option.description) }} />
              </label>
            ))}
            <div className="option own">
              <input
                type={question.multiSelect ? 'checkbox' : 'radio'}
                name={`${request.requestId}:${index}`}
                checked={ownFor(question)}
                onChange={(event) => chooseOwn(question, event.target.checked)}
                aria-label="Your own answer"
              />
              <input
                className="field"
                value={writtenFor(question)}
                // Clicking into the field or typing in it chooses it; tabbing past it or starting a scroll on it does not.
                onClick={() => chooseOwn(question, true)}
                onChange={(event) => {
                  setWritten({ ...written, [question.question]: event.target.value });
                  chooseOwn(question, true);
                }}
                placeholder={question.multiSelect ? 'Add your own answer' : 'Or write your own answer'}
                aria-label={`Your own answer to: ${question.header}`}
              />
            </div>
          </div>
          {question.options.some((option) => option.preview !== undefined) && (
            <div className="previews">
              {question.options.map((option) => (
                <figure className="preview" key={option.label} data-shown={option.label === previewedFor(question) ? '' : undefined}>
                  <figcaption dangerouslySetInnerHTML={{ __html: optionHtml(option.label) }} />
                  {option.preview === undefined ? <p className="quiet">No preview for this option.</p> : <pre>{option.preview}</pre>}
                </figure>
              ))}
            </div>
          )}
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

function PermissionCard({ request, onAnswer }: PermissionProps) {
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

export default function RequestCard(props: Props) {
  if (props.request.kind === 'question') return <QuestionCard {...props} />;
  return <PermissionCard request={props.request} onAnswer={props.onAnswer} />;
}
