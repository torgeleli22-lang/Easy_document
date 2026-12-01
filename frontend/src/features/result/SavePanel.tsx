import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { AnalysisResult } from '@shared/schemas/result';
import {
  documentFromResult,
  originalFromInput,
  putDocument,
  type SavedDocument,
} from '@/lib/archive';
import type { AnalysisInput } from '@/lib/analysisClient';
import { useAnalysis } from '@/state/AnalysisContext';

interface Props {
  result: AnalysisResult;
  /** 분석에 쓴 원본. 없으면(새로고침 등) 원본 보관을 고를 수 없습니다 */
  input: AnalysisInput | null;
  onClose: () => void;
}

/**
 * 보관함에 저장하기.
 *
 * 무엇이 어디에 남는지 저장 전에 분명히 알립니다. 풀이 글의 개인 식별 정보는 가리고,
 * 원본은 사용자가 고르면(기본: 보관) 그대로 이 기기 안에 함께 둡니다.
 */
export function SavePanel({ result, input, onClose }: Props) {
  const [title, setTitle] = useState(result.doc_type);
  const [memo, setMemo] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<SavedDocument | null>(null);
  const [failed, setFailed] = useState(false);
  const [keepOriginal, setKeepOriginal] = useState(input !== null);
  const { questions, setSavedId } = useAnalysis();


  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setFailed(false);
    try {
      const original = keepOriginal && input ? await originalFromInput(input) : null;
      const doc = documentFromResult(result, { title, memo, original, questions });
      await putDocument(doc);
      // 저장한 뒤에 묻는 질문도 이 문서에 이어서 적습니다.
      setSavedId(doc.id);
      setSaved(doc);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  if (saved) {
    return (
      <section className="save-panel" aria-live="polite">
        <h2 className="save-panel__title">보관함에 저장했어요</h2>
        <p>보관함에서 낱말 하나로 다시 찾아볼 수 있어요.</p>
        {saved.maskedLabels.length > 0 && (
          <p className="save-panel__masked">{saved.maskedLabels.join(', ')}는 가려서 저장했어요.</p>
        )}
        <div className="save-panel__actions">
          <Link to={`/archive/${saved.id}`} className="button button--primary">
            보관함에서 열기
          </Link>
        </div>
      </section>
    );
  }

  return (
    <form className="save-panel" onSubmit={handleSave}>
      <h2 className="save-panel__title">보관함에 저장</h2>
      <ul className="save-panel__facts">
        <li>이 기기(브라우저) 안에만 저장돼요. 서버로 보내지 않아요.</li>
        <li>풀이와 할 일 글에서는 주민등록번호·전화번호·카드 번호를 가려서 저장해요.</li>
        <li>
          {questions.length > 0
            ? `지금까지 주고받은 질문 ${questions.length}건도 함께 저장하고, 저장한 뒤에 묻는 질문도 이어서 남겨요.`
            : '저장한 뒤에 이 문서에 묻는 질문과 답도 함께 남겨요.'}
        </li>
        <li>지울 때까지 보관해요. 원본만 따로 지울 수도 있어요.</li>
      </ul>

      <div className="save-panel__original">
        <label className="save-panel__check">
          <input
            type="checkbox"
            checked={keepOriginal}
            disabled={input === null}
            onChange={(event) => setKeepOriginal(event.target.checked)}
          />
          <span>
            <strong>원본도 함께 보관</strong>
            <span className="save-panel__check-hint">
              나중에 기한이 맞는지 원본과 대조할 수 있어요.
              {input === null && ' (화면을 새로 불러와서 원본이 없어요)'}
            </span>
          </span>
        </label>
        {keepOriginal && (
          <p className="save-panel__warning" role="note">
            원본 사진·글에 적힌 개인정보(주민등록번호, 전화번호, 주소 등)는 가려지지 않고 그대로
            저장돼요. 여러 사람이 함께 쓰는 컴퓨터라면 보관하지 않는 편이 안전해요.
          </p>
        )}
      </div>

      <div>
        <label className="field-label" htmlFor="save-title">
          이름
        </label>
        <input
          id="save-title"
          className="field save-panel__field"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>

      <div>
        <label className="field-label" htmlFor="save-memo">
          메모 <span className="meta">(나중에 찾을 때 도움이 돼요)</span>
        </label>
        <textarea
          id="save-memo"
          className="field save-panel__field"
          rows={2}
          value={memo}
          onChange={(event) => setMemo(event.target.value)}
          placeholder="예: 김 교수님 수업, 11월 행정실에서 받음"
        />
      </div>

      {failed && (
        <p className="result-actions__error" role="alert">
          저장하지 못했어요. 브라우저 저장 공간을 확인해 주세요.
        </p>
      )}

      <div className="save-panel__actions">
        <button type="submit" className="button button--primary" disabled={saving}>
          {saving ? '저장하는 중…' : '저장하기'}
        </button>
        <button type="button" className="button button--quiet" onClick={onClose}>
          닫기
        </button>
      </div>
    </form>
  );
}
