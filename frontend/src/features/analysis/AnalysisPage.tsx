import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAnalysis } from '@/state/AnalysisContext';
import type { Stage } from '@/lib/analysisClient';
import { withRo } from '@/lib/korean';
import { DocTypeChooser } from './DocTypeChooser';
import { WaitingPanel } from './WaitingPanel';
import './analysis.css';

/** 사용자에게 보여줄 점검 단계 (기획서 FR-18) */
const STEPS: { stage: Stage; label: string; detail: string }[] = [
  { stage: 'uploading', label: '접수', detail: '문서를 받고 있습니다' },
  { stage: 'classifying', label: '문서 확인', detail: '어떤 문서인지 살펴봅니다' },
  { stage: 'analyzing', label: '내용 점검', detail: '조항과 기한을 하나씩 짚습니다' },
  { stage: 'verifying', label: '검증', detail: '날짜와 금액이 맞는지 대조합니다' },
];

const stageOrder: Stage[] = ['uploading', 'classifying', 'analyzing', 'verifying', 'done'];

/** 탭 제목. 다른 탭에 가 있어도 진행 상황과 완료를 알 수 있게 합니다 */
const BASE_TITLE = document.title;

/**
 * 점검 중 화면.
 *
 * 분석은 20초~2분 걸립니다. 기다리는 동안 문서 미리보기, 흐른 시간과 보통 걸리는 시간,
 * 늦어질 때의 안내를 보여줘 사용자가 "멈춘 건가?" 하고 불안해하지 않게 합니다 (기획서 2장).
 */
export function AnalysisPage() {
  const navigate = useNavigate();
  const {
    started,
    stage,
    statusMessage,
    label,
    narration,
    result,
    error,
    needsConfirmation,
    chooseDocType,
    keepDocType,
    input,
    reset,
  } = useAnalysis();
  // 사용자가 "다른 문서예요"를 눌러 종류를 고치려는 중인지
  const [choosing, setChoosing] = useState(false);

  const waiting = started && !result && !error;

  // 흐른 시간. 종류를 골라 다시 점검하면(접수 단계로 돌아가면) 처음부터 셉니다.
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (stage === 'uploading') setStartedAt(Date.now());
  }, [stage]);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [waiting]);
  const elapsed = Math.max(0, Math.round((now - startedAt) / 1000));

  // 탭 제목: 기다리는 동안 "(0:42) 점검 중", 다른 탭에 있을 때 끝나면 "✓ 점검 완료"
  useEffect(() => {
    if (waiting) {
      document.title = `(${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}) 점검 중 · ${BASE_TITLE}`;
    }
  }, [waiting, elapsed]);
  useEffect(() => {
    if (!result && !error) return;
    if (!document.hidden) {
      document.title = BASE_TITLE;
      return;
    }
    document.title = `${error ? '⚠ 점검 실패' : '✓ 점검 완료'} · ${BASE_TITLE}`;
    const restore = () => {
      if (!document.hidden) document.title = BASE_TITLE;
    };
    document.addEventListener('visibilitychange', restore);
    return () => document.removeEventListener('visibilitychange', restore);
  }, [result, error]);
  useEffect(
    () => () => {
      if (!document.hidden) document.title = BASE_TITLE;
    },
    [],
  );

  const handleCancel = () => {
    reset();
    document.title = BASE_TITLE;
    navigate('/', { replace: true });
  };

  // 새로고침 등으로 상태가 없으면 첫 화면으로 돌려보냅니다.
  useEffect(() => {
    if (!started) navigate('/', { replace: true });
  }, [started, navigate]);

  // 검증까지 끝나면 결과 화면으로 넘어갑니다. 종류를 물어봐야 하면 답을 기다립니다.
  useEffect(() => {
    if (result && !needsConfirmation && !choosing) navigate('/result', { replace: true });
  }, [result, needsConfirmation, choosing, navigate]);

  const handleChoose = (candidate: Parameters<typeof chooseDocType>[0]) => {
    setChoosing(false);
    chooseDocType(candidate);
  };

  const currentIndex = stageOrder.indexOf(stage);

  return (
    <div className="container section">
      <div className="progress-layout">
        <div className="progress-layout__rail">
          <span className="eyebrow">진행 상황</span>

          <ol className="rail">
            {STEPS.map((step, index) => {
              const state =
                index < currentIndex ? 'done' : index === currentIndex ? 'active' : 'waiting';
              return (
                <li key={step.stage} className={`rail__item rail__item--${state}`}>
                  <span className="rail__marker" aria-hidden="true">
                    {state === 'done' ? '✓' : index + 1}
                  </span>
                  <span className="rail__body">
                    <span className="rail__label">{step.label}</span>
                    <span className="rail__detail">{step.detail}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="progress-layout__main stack">
          <div>
            <h1 className="page-title title">문서를 점검하고 있습니다</h1>
            <p className="analysis__status" role="status" aria-live="polite">
              {statusMessage}
            </p>
          </div>

          {waiting && <WaitingPanel input={input} stage={stage} elapsed={elapsed} onCancel={handleCancel} />}

          {(needsConfirmation || choosing) && (
            <DocTypeChooser
              candidates={result?.candidates ?? []}
              current={label?.docType}
              reason={needsConfirmation ? 'low-confidence' : 'user'}
              onChoose={handleChoose}
              onKeep={needsConfirmation ? keepDocType : undefined}
              onClose={choosing && !needsConfirmation ? () => setChoosing(false) : undefined}
            />
          )}

          {label && !needsConfirmation && !choosing && (
            <section className="identified" aria-live="polite">
              <div className="identified__text">
                <span className="eyebrow">확인된 문서</span>
                <h2 className="identified__name title">{label.docType}</h2>
                <p className="meta">{withRo(label.docType)} 보고 점검을 진행합니다</p>
              </div>
              <button
                type="button"
                className="button button--secondary"
                onClick={() => setChoosing(true)}
              >
                다른 문서예요
              </button>
            </section>
          )}

          {narration && (
            <section className="transcript" aria-labelledby="narration-title">
              <h2 className="transcript__title" id="narration-title">
                점검 내용
              </h2>
              {/* 스트리밍 중에는 계속 바뀌므로 끝난 뒤에만 읽어주도록 off */}
              <p className="transcript__body" aria-live="off">
                {narration}
                {stage !== 'done' && <span className="transcript__caret" aria-hidden="true" />}
              </p>
            </section>
          )}

          {error && (
            <section className="card analysis__error" role="alert">
              <h2 className="card__title">점검을 마치지 못했습니다</h2>
              <p>{error}</p>
              <button
                type="button"
                className="button button--primary"
                onClick={() => navigate('/', { replace: true })}
              >
                처음으로 돌아가기
              </button>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
