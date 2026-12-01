import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { AnalysisResult, QuestionAnswer } from '@shared/schemas/result';
import { createFollowUpClient } from '@/lib/client';
import './followUp.css';

interface Turn {
  question: string;
  status: 'pending' | 'done' | 'error';
  answer?: QuestionAnswer;
  error?: string;
}

interface Props {
  result: AnalysisResult;
  /** 근거의 "원문 보기"를 누르면 그 부분 풀이로 이동하고 원본에 표시합니다 */
  onSelect: (passageId: string) => void;
}

const MAX_QUESTION_LENGTH = 300;

/**
 * 문서에 질문하기.
 *
 * "내 경우엔 얼마?"처럼 요약에 다 담을 수 없는 질문에 문서만 근거로 답합니다.
 * 답마다 원문 근거를 붙이고, 서버가 근거 구절이 정말 원문에 있는지 확인한 것만 보여줍니다.
 * 근거를 누르면 왼쪽 원본에서 그 부분이 밝게 표시됩니다.
 */
export function AskPanel({ result, onSelect }: Props) {
  const client = useMemo(() => createFollowUpClient(), []);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const controller = useRef<AbortController | null>(null);

  // 화면을 떠나면 기다리던 요청을 멈춥니다
  useEffect(() => () => controller.current?.abort(), []);

  const pending = turns.some((turn) => turn.status === 'pending');
  const lastAnswer = [...turns].reverse().find((turn) => turn.answer)?.answer;
  const suggestions = (lastAnswer?.follow_ups.length ? lastAnswer.follow_ups : result.suggested_questions ?? []).filter(
    (question) => !turns.some((turn) => turn.question === question),
  );

  const ask = async (raw: string) => {
    const question = raw.trim().slice(0, MAX_QUESTION_LENGTH);
    if (!question || pending) return;
    setDraft('');
    const history = turns
      .filter((turn) => turn.answer)
      .map((turn) => ({ question: turn.question, answer: turn.answer!.answer }));
    setTurns((current) => [...current, { question, status: 'pending' }]);

    controller.current = new AbortController();
    try {
      const answer = await client.ask({ result, question, history }, controller.current.signal);
      setTurns((current) =>
        current.map((turn, index) => (index === current.length - 1 ? { ...turn, status: 'done', answer } : turn)),
      );
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      const message = error instanceof Error ? error.message : '답을 받지 못했어요. 다시 시도해 주세요.';
      setTurns((current) =>
        current.map((turn, index) => (index === current.length - 1 ? { ...turn, status: 'error', error: message } : turn)),
      );
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void ask(draft);
  };

  const passageOrder = new Map(result.passages.map((passage) => [passage.id, passage.order]));

  return (
    <div className="ask">
      {turns.length > 0 && (
        <ol className="ask__turns">
          {turns.map((turn, index) => (
            <li key={index} className="ask__turn">
              <p className="ask__question">{turn.question}</p>
              {turn.status === 'pending' && (
                <p className="ask__answer ask__answer--pending" role="status">
                  문서를 다시 읽고 있어요…
                </p>
              )}
              {turn.status === 'error' && (
                <p className="ask__answer ask__answer--error" role="alert">
                  {turn.error}
                </p>
              )}
              {turn.answer && (
                <div className="ask__answer">
                  {!turn.answer.found && <span className="tag tag--neutral">문서에 없는 내용</span>}
                  <p>{turn.answer.answer}</p>
                  {turn.answer.citations.length > 0 ? (
                    <ul className="ask__citations" aria-label="근거">
                      {turn.answer.citations.map((citation) => (
                        <li key={citation.passage_id}>
                          <span className="ask__quote">“{citation.quote}”</span>
                          <button
                            type="button"
                            className="ask__link"
                            onClick={() => onSelect(citation.passage_id)}
                          >
                            원문 보기{passageOrder.has(citation.passage_id) && ` (${passageOrder.get(citation.passage_id)}번째 부분)`}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    turn.answer.found && (
                      <p className="note">근거 구절을 원문에서 확인하지 못했어요. 왼쪽 원본과 한 번 대조해 주세요.</p>
                    )
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}

      {suggestions.length > 0 && (
        <div className="ask__suggestions" aria-label="이런 걸 물어볼 수 있어요">
          {suggestions.map((question) => (
            <button
              key={question}
              type="button"
              className="ask__chip"
              disabled={pending}
              onClick={() => void ask(question)}
            >
              {question}
            </button>
          ))}
        </div>
      )}

      <form className="ask__form" onSubmit={handleSubmit}>
        <label className="sr-only" htmlFor="ask-input">
          문서에 질문하기
        </label>
        <input
          id="ask-input"
          className="field ask__input"
          value={draft}
          maxLength={MAX_QUESTION_LENGTH}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="예: 4구간 학생은 개편 후 얼마 받아?"
          autoComplete="off"
        />
        <button type="submit" className="button button--primary" disabled={pending || !draft.trim()}>
          {pending ? '답하는 중…' : '묻기'}
        </button>
      </form>
      <p className="note">
        이 문서에 적힌 내용으로만 답하고, 답마다 원문 근거를 붙여요. 질문할 때 문서 내용을 다시 보내지만 서버에는
        저장하지 않아요. AI 답은 틀릴 수 있으니 중요한 내용은 근거를 확인해 주세요.
      </p>
    </div>
  );
}
