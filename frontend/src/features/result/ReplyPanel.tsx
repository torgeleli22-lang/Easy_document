import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { ReplyAudience, ReplyFormat } from '@shared/schemas/result';
import type { ReplySource } from '@/lib/analysisClient';
import { createFollowUpClient } from '@/lib/client';
import './followUp.css';

const AUDIENCES: { value: ReplyAudience; label: string }[] = [
  { value: 'professor', label: '교수님께' },
  { value: 'colleague', label: '동료·학과에' },
  { value: 'student', label: '학생에게' },
  { value: 'external', label: '보낸 기관에' },
];

const FORMATS: { value: ReplyFormat; label: string }[] = [
  { value: 'email', label: '이메일' },
  { value: 'message', label: '문자·메신저' },
  { value: 'official', label: '회신 공문' },
];

/**
 * 회신·전달 글 초안.
 *
 * 문서를 받은 뒤 "정리해서 다시 알리는" 일을 줄입니다. 원문 대신 이미 만든 요약·핵심·할 일만 보내
 * 입력이 작고 빠릅니다. 초안은 고쳐 쓸 수 있게 입력 칸에 넣고, 복사해서 메일·메신저에 붙여 씁니다.
 */
export function ReplyPanel({ source }: { source: ReplySource }) {
  const client = useMemo(() => createFollowUpClient(), []);
  const [audience, setAudience] = useState<ReplyAudience>('professor');
  const [format, setFormat] = useState<ReplyFormat>('email');
  const [note, setNote] = useState('');
  const [status, setStatus] = useState<'idle' | 'pending' | 'error'>('idle');
  const [error, setError] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setStatus('pending');
    setCopied(false);
    controller.current = new AbortController();
    try {
      const draft = await client.draftReply({ source, audience, format, note: note.trim() }, controller.current.signal);
      setSubject(draft.subject);
      setBody(draft.body);
      setStatus('idle');
    } catch (failure) {
      if (failure instanceof DOMException && failure.name === 'AbortError') return;
      setError(failure instanceof Error ? failure.message : '초안을 만들지 못했어요. 다시 시도해 주세요.');
      setStatus('error');
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(subject ? `${subject}\n\n${body ?? ''}` : body ?? '');
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="reply">
      <form className="reply__form" onSubmit={handleSubmit}>
        <fieldset className="reply__choices">
          <legend className="field-label">누구에게</legend>
          {AUDIENCES.map((option) => (
            <label key={option.value} className="reply__choice">
              <input
                type="radio"
                name="reply-audience"
                value={option.value}
                checked={audience === option.value}
                onChange={() => setAudience(option.value)}
              />
              {option.label}
            </label>
          ))}
        </fieldset>
        <fieldset className="reply__choices">
          <legend className="field-label">어떤 형식으로</legend>
          {FORMATS.map((option) => (
            <label key={option.value} className="reply__choice">
              <input
                type="radio"
                name="reply-format"
                value={option.value}
                checked={format === option.value}
                onChange={() => setFormat(option.value)}
              />
              {option.label}
            </label>
          ))}
        </fieldset>
        <div>
          <label className="field-label" htmlFor="reply-note">
            덧붙일 말 (선택)
          </label>
          <input
            id="reply-note"
            className="field reply__note"
            value={note}
            maxLength={300}
            onChange={(event) => setNote(event.target.value)}
            placeholder="예: 학과 회의 때 같이 논의하자고 덧붙여 줘"
          />
        </div>
        <button type="submit" className="button button--primary" disabled={status === 'pending'}>
          {status === 'pending' ? '쓰는 중…' : body === null ? '초안 만들기' : '다시 만들기'}
        </button>
        {status === 'error' && (
          <p className="ask__answer--error" role="alert">
            {error}
          </p>
        )}
      </form>

      {body !== null && (
        <div className="reply__draft">
          {format !== 'message' && (
            <>
              <label className="field-label" htmlFor="reply-subject">
                제목
              </label>
              <input
                id="reply-subject"
                className="field"
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
              />
            </>
          )}
          <label className="field-label" htmlFor="reply-body">
            본문 (고쳐 쓸 수 있어요)
          </label>
          <textarea
            id="reply-body"
            className="field reply__body"
            value={body}
            rows={12}
            onChange={(event) => setBody(event.target.value)}
          />
          <div className="reply__actions">
            <button type="button" className="button button--secondary" onClick={handleCopy}>
              복사하기
            </button>
            <span role="status" className="note">
              {copied ? '복사했어요. 메일이나 메신저에 붙여넣으세요.' : ''}
            </span>
          </div>
          <p className="note">
            [이름]처럼 대괄호로 비운 곳은 직접 채워 주세요. 보내기 전에 날짜와 금액을 원문과 한 번 더 확인해 주세요.
          </p>
        </div>
      )}
    </div>
  );
}
