import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAnalysis } from '@/state/AnalysisContext';
import { isMockMode } from '@/lib/client';
import { laborContractText } from '@/mocks/laborContract';
import { buildDepartmentNotice } from '@/mocks/departmentNotice';
import './capture.css';

/** 백엔드 없이도 흐름을 끝까지 볼 수 있게 붙여넣을 예시 문서 */
const EXAMPLES = [
  { label: '학과 공문 (마감 여러 개)', text: () => buildDepartmentNotice().text },
  { label: '근로계약서', text: () => laborContractText },
];

/** 점검 절차 안내. 맡기기 전에 무슨 일이 일어나는지 먼저 보여줍니다 */
const STEPS = [
  {
    number: '01',
    title: '문서를 맡깁니다',
    body: '사진을 찍거나 파일을 고르면 됩니다. 어떤 종류인지 고르실 필요는 없어요.',
  },
  {
    number: '02',
    title: '항목별로 점검합니다',
    body: '무슨 문서인지 확인하고, 해야 할 일과 기한, 주의할 조항을 하나씩 짚습니다.',
  },
  {
    number: '03',
    title: '보관하고 일정으로 챙깁니다',
    body: '보관함에 저장하면 기한이 일정 달력에 모이고, 나중에 낱말 하나로 다시 찾아볼 수 있어요.',
  },
];

/** 점검 범위. 무엇까지 봐주는지 미리 알려야 맡길 마음이 생깁니다 */
const SCOPE = [
  { label: '계약서', detail: '근로계약서, 전세계약서 등 조항을 꼼꼼히 봅니다' },
  { label: '공문·고지서', detail: '언제까지 무엇을 해야 하는지 정리합니다' },
  {
    label: '증명서·설명서',
    detail: '기본증명서, 설명서처럼 기한이 없는 문서도 풀어서 보관해 둡니다',
  },
];

/** 맡길 수 있는 파일인지 (사진 또는 PDF) */
function isAcceptable(file: File): boolean {
  return file.type.startsWith('image/') || file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

/** 끌어 온 것이 파일인지 (글자를 끌어 온 경우는 무시) */
function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}

/**
 * 첫 화면.
 *
 * 문서 종류를 미리 고르게 하지 않고, 프롬프트도 받지 않습니다 (기획서 2장).
 * 화면은 "맡기면 점검해 드립니다"라는 흐름 하나로 읽히게 구성했습니다.
 */
export function CapturePage() {
  const navigate = useNavigate();
  const { start } = useAnalysis();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pastedText, setPastedText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  /** 고르기·끌어 놓기·붙여넣기 모두 여기로 모입니다 */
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
      start({ kind: 'files', files });
      navigate('/analysis');
    },
    [start, navigate],
  );

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    // 같은 사진을 다시 골라도 change가 일어나도록 비워 둡니다.
    event.target.value = '';
    acceptFiles(files);
  };

  // 화면 어디에 끌어 놓아도 받습니다. 놓친 파일을 브라우저가 열어 버려 화면을 떠나는 일도 막습니다.
  useEffect(() => {
    let depth = 0;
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
    // Ctrl+V: 복사한 파일이나 캡처한 화면(이미지)이 있으면 맡깁니다. 글자만 있으면 평소처럼 붙여넣어집니다.
    const onPaste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length === 0) return;
      event.preventDefault();
      acceptFiles(files);
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('paste', onPaste);
    };
  }, [acceptFiles]);

  const handleTextSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!pastedText.trim()) return;

    start({ kind: 'text', text: pastedText });
    navigate('/analysis');
  };

  return (
    <>
      <section className="hero">
        <div className="container hero__inner">
          <div className="hero__copy">
            <span className="eyebrow">문서 점검</span>
            <h1 className="hero__title title">
              이 문서가 무엇을 요구하는지,
              <br />
              대신 짚어 드립니다
            </h1>
            <p className="hero__lead">
              계약서든 공문이든 사진 한 장만 맡기시면 됩니다. 어려운 말을 쉽게 풀고, 언제까지 무엇을
              해야 하는지, 조심할 부분은 없는지 항목별로 점검해 알려드려요.
            </p>

            <ul className="hero__assurances">
              <li>서버에 저장하지 않음</li>
              <li>마감은 일정 달력으로</li>
              <li>원본과 대조해 확인</li>
            </ul>
          </div>

          <div className={`intake${dragging ? ' intake--dragging' : ''}`}>
            {dragging && (
              <div className="intake__drop" aria-hidden="true">
                <strong>여기에 놓으면 점검을 시작해요</strong>
                <span>사진 여러 장 또는 PDF 한 개</span>
              </div>
            )}
            <div className="intake__header">
              <h2 className="intake__title title">점검 맡기기</h2>
              <p className="intake__subtitle">사진은 여러 장을 한 번에, PDF는 한 개씩 고를 수 있어요</p>
            </div>

            <button
              type="button"
              className="button button--primary button--block button--large"
              onClick={() => fileInputRef.current?.click()}
            >
              사진 찍거나 파일 고르기
            </button>

            <p className="intake__shortcut meta">
              파일을 이 화면에 끌어다 놓거나, 복사한 뒤 <kbd>Ctrl</kbd>+<kbd>V</kbd>로 붙여넣어도 돼요
            </p>

            {notice && (
              <p className="intake__notice" role="alert">
                {notice}
              </p>
            )}

            <input
              ref={fileInputRef}
              type="file"
              className="sr-only"
              accept="image/*,application/pdf"
              capture="environment"
              multiple
              onChange={handleFileChange}
            />

            <div className="intake__divider">
              <span>또는 글로 붙여넣기</span>
            </div>

            <form onSubmit={handleTextSubmit} className="intake__form">
              <label className="sr-only" htmlFor="pasted-text">
                점검할 문서 내용
              </label>
              <textarea
                id="pasted-text"
                className="intake__textarea"
                value={pastedText}
                onChange={(event) => setPastedText(event.target.value)}
                rows={4}
                placeholder="문자나 메일로 받은 내용을 붙여넣으세요"
              />
              <button
                type="submit"
                className="button button--secondary button--block"
                disabled={!pastedText.trim()}
              >
                이 내용 점검하기
              </button>
            </form>

            {isMockMode && (
              <div className="intake__examples">
                <span className="meta">예시 문서로 해보기</span>
                {EXAMPLES.map((example) => (
                  <button
                    key={example.label}
                    type="button"
                    className="button button--quiet"
                    onClick={() => setPastedText(example.text())}
                  >
                    {example.label}
                  </button>
                ))}
              </div>
            )}

            <div className="intake__guide">
              <h3 className="intake__guide-title">사진은 이렇게 찍어주세요</h3>
              <ul className="intake__guide-list">
                <li>문서의 네 귀퉁이가 모두 보이게</li>
                <li>밝은 곳에서 그림자가 지지 않게</li>
                <li>글씨가 흐리면 조금 더 가까이에서</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <h2 className="section__title title">점검은 이렇게 진행됩니다</h2>

          <ol className="steps">
            {STEPS.map((step) => (
              <li key={step.number} className="steps__item">
                <span className="steps__number title" aria-hidden="true">
                  {step.number}
                </span>
                <h3 className="steps__title">{step.title}</h3>
                <p className="steps__body">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="section scope">
        <div className="container">
          <h2 className="section__title title">어떤 문서를 봐 드리나요</h2>

          <ul className="scope__list">
            {SCOPE.map((item) => (
              <li key={item.label} className="scope__item">
                <h3 className="scope__label">{item.label}</h3>
                <p className="scope__detail">{item.detail}</p>
              </li>
            ))}
          </ul>

          <p className="scope__note">
            종류를 가리지 않습니다. 무엇을 올리셔도 먼저 어떤 문서인지 확인한 뒤, 그에 맞는 방식으로
            점검합니다.
          </p>
        </div>
      </section>
    </>
  );
}
