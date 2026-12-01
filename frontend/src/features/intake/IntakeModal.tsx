import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAnalysis } from '@/state/AnalysisContext';
import { useIntake } from '@/state/IntakeContext';
import { isMockMode } from '@/lib/client';
import { isPdfFile } from '@/lib/pdf';
import { laborContractText } from '@/mocks/laborContract';
import { buildDepartmentNotice } from '@/mocks/departmentNotice';
import './intake.css';

/** 백엔드 없이도 흐름을 끝까지 볼 수 있게 붙여넣을 예시 문서 */
const EXAMPLES = [
  { label: '학과 공문 (마감 여러 개)', text: () => buildDepartmentNotice().text },
  { label: '근로계약서', text: () => laborContractText },
];

/** 맡기면 일어나는 일. 실제 진행은 다음 화면에서 보여주고, 여기서는 무엇을 하는지만 알립니다 */
const WHAT_HAPPENS = ['본문 읽기 (사진·PDF는 표 모양까지)', '해야 할 일과 기한 찾기', '쉬운 말 해설 쓰기', '질문·회신 준비'];

function isAcceptable(file: File): boolean {
  return file.type.startsWith('image/') || isPdfFile(file);
}

/** 끌어 온 것이 파일인지 (글자를 끌어 온 경우는 무시) */
function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}

/**
 * 문서 업로드 등록 창.
 *
 * 사진·PDF는 고르거나 끌어 놓거나 Ctrl+V로, 글은 붙여넣어 맡깁니다. 종류를 미리 고르게 하지 않습니다.
 * 창이 열려 있는 동안에만 화면 전체의 끌어 놓기·붙여넣기를 받습니다. Esc나 바깥을 누르면 닫힙니다.
 */
export function IntakeModal() {
  const { isOpen, close } = useIntake();
  const navigate = useNavigate();
  const { start } = useAnalysis();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [pastedText, setPastedText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const acceptFiles = useCallback(
    (files: File[]) => {
      if (files.length === 0) return;
      const rejected = files.filter((file) => !isAcceptable(file));
      if (rejected.length > 0) {
        setNotice(
          `${rejected.map((file) => file.name || '이 파일').join(', ')}은(는) 맡길 수 없어요. 사진(JPG·PNG)이나 PDF만 받아요. 한글(HWP) 문서는 PDF로 저장해서 맡겨 주세요.`,
        );
        return;
      }
      setNotice(null);
      close();
      start({ kind: 'files', files });
      navigate('/analysis');
    },
    [start, navigate, close],
  );

  // 열려 있는 동안: Esc로 닫기, 화면 어디에 끌어 놓아도 받기, Ctrl+V로 파일 붙여넣기
  useEffect(() => {
    if (!isOpen) return;
    let depth = 0;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && close();
    const onEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth += 1;
      setDragging(true);
    };
    const onOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const onLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      acceptFiles(Array.from(event.dataTransfer?.files ?? []));
    };
    const onPaste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length === 0) return;
      event.preventDefault();
      acceptFiles(files);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('paste', onPaste);
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('paste', onPaste);
      previous?.focus?.();
    };
  }, [isOpen, acceptFiles, close]);

  if (!isOpen) return null;

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    // 같은 파일을 다시 골라도 change가 일어나도록 비워 둡니다.
    event.target.value = '';
    acceptFiles(files);
  };

  const handleTextSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!pastedText.trim()) return;
    close();
    start({ kind: 'text', text: pastedText });
    setPastedText('');
    navigate('/analysis');
  };

  return (
    <div className="modal" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && close()}>
      <div
        ref={dialogRef}
        className="modal__dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="intake-title"
        tabIndex={-1}
      >
        <header className="modal__head">
          <h2 id="intake-title" className="modal__title">
            문서 업로드
          </h2>
          <button type="button" className="modal__close" aria-label="닫기" onClick={close}>
            ✕
          </button>
        </header>

        <div className="modal__body intake-grid">
          <div className="intake-grid__left">
            <button
              type="button"
              className={`dropzone${dragging ? ' is-dragging' : ''}`}
              onClick={() => fileInputRef.current?.click()}
            >
              <strong className="dropzone__title">{dragging ? '여기에 놓으면 점검을 시작해요' : '사진 찍거나 파일 고르기'}</strong>
              <span className="dropzone__hint">
                사진 여러 장 또는 PDF 한 개 · 이 창에 끌어다 놓거나 <kbd>Ctrl</kbd>+<kbd>V</kbd>로 붙여넣어도 돼요
              </span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              className="sr-only"
              accept="image/*,application/pdf"
              capture="environment"
              multiple
              onChange={handleFileChange}
            />
            {notice && (
              <p className="intake-notice" role="alert">
                {notice}
              </p>
            )}

            <ol className="checklist" aria-label="맡기면 하는 일">
              {WHAT_HAPPENS.map((step, index) => (
                <li key={step}>
                  <span className="checklist__mark" aria-hidden="true">
                    {index + 1}
                  </span>
                  {step}
                </li>
              ))}
            </ol>
          </div>

          <form className="intake-grid__right" onSubmit={handleTextSubmit} id="intake-text-form">
            <label className="field-label" htmlFor="pasted-text">
              또는 글로 붙여넣기
            </label>
            <textarea
              id="pasted-text"
              className="field intake-textarea"
              value={pastedText}
              onChange={(event) => setPastedText(event.target.value)}
              rows={8}
              placeholder="문자나 메일로 받은 내용을 붙여넣으세요"
            />
            {isMockMode && (
              <div className="intake-examples">
                <span className="meta">예시 문서로 해보기</span>
                {EXAMPLES.map((example) => (
                  <button
                    key={example.label}
                    type="button"
                    className="filter__chip"
                    onClick={() => setPastedText(example.text())}
                  >
                    {example.label}
                  </button>
                ))}
              </div>
            )}
            <p className="meta">
              사진은 문서의 네 귀퉁이가 보이게, 밝은 곳에서 찍어 주세요. 맡긴 문서는 서버에 저장하지 않아요.
            </p>
          </form>
        </div>

        <footer className="modal__foot">
          <button type="button" className="button button--secondary" onClick={close}>
            취소
          </button>
          <button type="submit" form="intake-text-form" className="button button--primary" disabled={!pastedText.trim()}>
            이 글 점검하기
          </button>
        </footer>
      </div>
    </div>
  );
}
