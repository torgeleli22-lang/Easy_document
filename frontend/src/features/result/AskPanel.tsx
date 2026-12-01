import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { AskContext, QaTurn } from '@/lib/analysisClient';
import { createFollowUpClient } from '@/lib/client';
import './followUp.css';

interface Props {
  context: AskContext;
  /** 이 문서에 대해 지금까지 주고받은 질문 (화면을 옮기거나 보관해도 남도록 바깥에서 들고 있습니다) */
  turns: QaTurn[];
  /** 새 답을 받으면 불립니다. 바깥에서 내역에 더하고, 보관한 문서면 보관함에도 적습니다 */
  onAnswered: (turn: QaTurn) => void;
  /** 근거의 "원문 보기"를 누르면 원본에서 그 부분을 보여줍니다. 없으면 버튼을 숨깁니다 */
  onSelect?: (passageId: string) => void;
}

/** 아직 답을 받지 못한 질문 (이 화면에만 잠깐 있음) */
interface Pending {
  question: string;
  error?: string;
}

const MAX_QUESTION_LENGTH = 300;

/**
 * 문서에 질문하기.
 *
 * "내 경우엔 얼마?"처럼 요약에 다 담을 수 없는 질문에 문서만 근거로 답합니다.
 * 답마다 원문 근거를 붙이고, 서버가 근거 구절이 정말 원문에 있는지 확인한 것만 보여줍니다.
 * 근거를 누르면 왼쪽 원본에서 그 부분이 밝게 표시됩니다.
 */
export function AskPanel({ context, turns, onAnswered, onSelect }: Props) {
  const client = useMemo(() => createFollowUpClient(), []);
  const [waiting, setWaiting] = useState<Pending | null>(null);
  const [draft, setDraft] = useState('');
  const controller = useRef<AbortController | null>(null);

  // 화면을 떠나면 기다리던 요청을 멈춥니다
  useEffect(() => () => controller.current?.abort(), []);

  const pending = waiting !== null && !waiting.error;
  const lastAnswer = turns[turns.length - 1]?.answer;
  const suggestions = (lastAnswer?.follow_ups.length ? lastAnswer.follow_ups : context.suggestions).filter(
    (question) => !turns.some((turn) => turn.question === question),
  );

  const ask = async (raw: string) => {
    const question = raw.trim().slice(0, MAX_QUESTION_LENGTH);
    if (!question || pending) return;
    setDraft('');
    setWaiting({ question });

    controller.current = new AbortController();
    try {
      const answer = await client.ask(
        {
          context,
          question,
          // 같은 문서에 대한 대화는 모두 보내 앞의 질문을 이어받게 합니다.
          history: turns.map((turn) => ({ question: turn.question, answer: turn.answer.answer })),
        },
        controller.current.signal,
      );
      setWaiting(null);
      onAnswered({ question, answer, askedAt: new Date().toISOString() });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setWaiting({ question, error: error instanceof Error ? error.message : '답을 받지 못했어요. 다시 시도해 주세요.' });
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void ask(draft);
  };

  const passageOrder = new Map(context.passages.map((passage) => [passage.id, passage.order]));

  return (
    <div className="ask">
      {(turns.length > 0 || waiting) && (
        <ol className="ask__turns">
          {turns.map((turn, index) => (
            <li key={index} className="ask__turn">
              <p className="ask__question">{turn.question}</p>
              <div className="ask__answer">
                {!turn.answer.found && <span className="tag tag--neutral">문서에 없는 내용</span>}
                <p>{turn.answer.answer}</p>
                {turn.answer.citations.length > 0 ? (
                  <ul className="ask__citations" aria-label="근거">
                    {turn.answer.citations.map((citation) => (
                      <li key={citation.passage_id}>
                        <span className="ask__quote">“{citation.quote}”</span>
                        {onSelect && (
                          <button type="button" className="ask__link" onClick={() => onSelect(citation.passage_id)}>
                            원문 보기
                            {passageOrder.has(citation.passage_id) && ` (${passageOrder.get(citation.passage_id)}번째 부분)`}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  turn.answer.found && (
                    <p className="note">근거 구절을 원문에서 확인하지 못했어요. 원본과 한 번 대조해 주세요.</p>
                  )
                )}
              </div>
            </li>
          ))}
          {waiting && (
            <li className="ask__turn">
              <p className="ask__question">{waiting.question}</p>
              {waiting.error ? (
                <p className="ask__answer ask__answer--error" role="alert">
                  {waiting.error}
                </p>
              ) : (
                <p className="ask__answer ask__answer--pending" role="status">
                  문서를 다시 읽고 있어요…
                </p>
              )}
            </li>
          )}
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
        이 문서에 적힌 내용으로만 답하고, 답마다 원문 근거를 붙여요. 앞에서 주고받은 대화를 이어받아 답하고, 질문 내역은
        보관함에 저장하면 문서와 함께 남아요. 질문할 때 문서 내용을 다시 보내지만 서버에는 저장하지 않아요.
      </p>
    </div>
  );
}
