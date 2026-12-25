import type { Step } from '../chat.js';
import { CheckIcon, ChevronIcon } from '../icons.js';
import { Markdown, type OpenImage, type Pending, optionHtml } from './Conversation.js';
import type { Question } from './Requests.js';

type Props = {
  // The key the view holds its place by.
  anchor: string;
  step: Step;
  pending: Pending;
  sessionId: string;
  onOpenImage: OpenImage;
  onError: (message: string) => void;
};

// The options an answer names. The answer to a multiple-choice question lists their labels, divided by commas.
function isPicked(question: Question, label: string, answer: string): boolean {
  const picks = answer.split('\n')[0]!;
  return picks === label || (question.multiSelect && `, ${picks}, `.includes(`, ${label}, `));
}

// A question that cannot be answered here (any more): what Claude asked and what the owner said to it.
export default function AskedCard({ anchor, step, pending, sessionId, onOpenImage, onError }: Props) {
  const questions = step.args.questions as Question[];
  const waiting = step.result === null && pending === 'waiting';
  const answers = step.result === null || step.result.answers === undefined ? {} : step.result.answers;
  return (
    <section className="asked" data-anchor={anchor} data-waiting={waiting || undefined}>
      {questions.map((question) => {
        const answer = answers[question.question];
        const others = question.options.filter((option) => answer === undefined || !isPicked(question, option.label, answer));
        const picked = question.options.filter((option) => !others.includes(option));
        return (
          <div className="question" key={question.question}>
            <h2 className="request-title">{question.header}</h2>
            <div className="question-text">
              <Markdown text={question.question} question sessionId={sessionId} onOpenImage={onOpenImage} onError={onError} />
            </div>
            {answer !== undefined && (
              <div className="asked-answer">
                <CheckIcon />
                <span className="visually-hidden">Your answer: </span>
                {picked.length === 1 && picked[0]!.label === answer ? <span dangerouslySetInnerHTML={{ __html: optionHtml(answer) }} /> : <span>{answer}</span>}
              </div>
            )}
            {/* Between an answer given here and its result there is nothing to say: it is on its way. */}
            {answer === undefined && !(step.result === null && pending === 'running') && (
              <p className="quiet">{waiting ? 'Waits for an answer in the terminal.' : 'Not answered.'}</p>
            )}
            {others.length > 0 && (
              <details className="asked-others">
                <summary>
                  <span>
                    {others.length} {answer === undefined ? '' : 'other '}
                    {others.length === 1 ? 'option' : 'options'}
                  </span>
                  <ChevronIcon className="tool-chevron" />
                </summary>
                <ul>
                  {others.map((option) => (
                    <li key={option.label}>
                      <span className="option-label" dangerouslySetInnerHTML={{ __html: optionHtml(option.label) }} />
                      <span className="option-desc" dangerouslySetInnerHTML={{ __html: optionHtml(option.description) }} />
                      {option.preview !== undefined && <pre>{option.preview}</pre>}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        );
      })}
    </section>
  );
}
