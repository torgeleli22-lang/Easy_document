import { useEffect, useState } from 'react';
import type { AnalysisInput, Stage } from '@/lib/analysisClient';
import { isPdfFile, renderPdfPages } from '@/lib/pdf';

/**
 * 기다리는 동안의 화면.
 *
 * 분석은 짧으면 20초, 사진·표가 많으면 2분까지 걸립니다. 그동안 "멈춘 건가?" 하는 불안을 줄이려고
 * - 올린 문서를 보여주며 읽는 중임을 표시하고,
 * - 흐른 시간과 이 문서의 보통 걸리는 시간을 함께 알려주고,
 * - 예상보다 길어지면 이유와 할 수 있는 일을 알려주고,
 * - 기다리는 동안 다 되면 할 수 있는 일을 소개합니다.
 * 진행 막대는 실제 진행률이 아니라 "보통 걸리는 시간" 기준의 추정이라, 끝나기 전에는 꽉 차지 않습니다.
 */

interface Props {
  input: AnalysisInput | null;
  stage: Stage;
  /** 흐른 시간 (초) */
  elapsed: number;
  onCancel: () => void;
}

/** 문서 종류별 보통 걸리는 시간 (초). 실측으로 다듬을 값입니다 */
function expectedSeconds(input: AnalysisInput | null): { min: number; max: number; label: string } {
  if (!input || input.kind === 'text') return { min: 15, max: 45, label: '보통 20~40초' };
  if (input.files.some(isPdfFile)) return { min: 20, max: 90, label: '보통 30초~1분 반' };
  const count = input.files.length;
  if (count <= 1) return { min: 25, max: 60, label: '보통 30초~1분' };
  return { min: 30 + count * 8, max: 60 + count * 12, label: `사진 ${count}장이면 보통 1~2분` };
}

/** 단계별로 막대가 적어도 이만큼은 차 있게 합니다 */
const STAGE_FLOOR: Record<Stage, number> = {
  uploading: 0.04,
  classifying: 0.12,
  analyzing: 0.25,
  verifying: 0.95,
  done: 1,
};

/** 서버가 결과를 기다려 주는 한도(5분)에 가까워지면 다르게 안내합니다 */
const NEAR_LIMIT_SECONDS = 240;

const TIPS = [
  '다 되면 왼쪽에 원본, 오른쪽에 쉬운 풀이가 나란히 나와요. 오른쪽을 읽으면 왼쪽 원본의 그 부분이 밝아져요.',
  '결과 화면의 "문서에 질문하기"에서 "내 경우엔 어떻게 돼?"처럼 물어보면, 문서에서 찾아 원문 그대로 보여 드려요.',
  '날짜와 금액은 AI가 옮긴 뒤 원문과 한 번 더 대조해요.',
  '"전달·회신 글 만들기"로 교수님·학생에게 보낼 안내 글 초안을 바로 만들 수 있어요.',
  '보관함에 저장하면 나중에 여러 문서를 골라 "이런 지침이 있었나?" 하고 물어볼 수 있어요.',
];
const TIP_SECONDS = 8;

function formatElapsed(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return minutes > 0 ? `${minutes}분 ${String(rest).padStart(2, '0')}초` : `${rest}초`;
}

export function WaitingPanel({ input, stage, elapsed, onCancel }: Props) {
  const expected = expectedSeconds(input);
  // 보통 걸리는 시간의 중간쯤에 80% 언저리가 되도록 완만하게 차오르고, 끝나기 전에는 95%를 넘지 않습니다.
  const estimate = 0.9 * (1 - Math.exp(-elapsed / ((expected.min + expected.max) / 2 / 1.6)));
  const progress = Math.min(0.95, Math.max(STAGE_FLOOR[stage], estimate));
  const tip = TIPS[Math.floor(elapsed / TIP_SECONDS) % TIPS.length];
  const slow = elapsed > expected.max;
  const nearLimit = elapsed > NEAR_LIMIT_SECONDS;

  return (
    <section className="waiting" aria-label="점검 진행 상황">
      <DocumentPreview input={input} />

      <div className="waiting__meter">
        <div className="waiting__times">
          <span>
            <strong>{formatElapsed(elapsed)}</strong> 지났어요
          </span>
          <span className="meta">{expected.label}</span>
        </div>
        <div
          className="waiting__bar"
          role="progressbar"
          aria-label="예상 진행"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
        >
          <span className="waiting__fill" style={{ width: `${progress * 100}%` }} />
        </div>
      </div>

      {slow && (
        <p className="waiting__slow" role="status">
          {nearLimit
            ? '아주 오래 걸리고 있어요. 조금 더 기다려도 되고, 그만둔 뒤 사진 수를 줄이거나 필요한 쪽만 나눠서 다시 맡겨도 돼요.'
            : '평소보다 조금 오래 걸리고 있어요. 사진이 여러 장이거나 표가 많으면 시간이 더 걸려요. 이 창을 닫지 말고 기다려 주세요.'}
        </p>
      )}

      <aside className="waiting__tip" aria-live="off">
        <span className="eyebrow">기다리는 동안</span>
        <p key={tip}>{tip}</p>
      </aside>

      <div>
        <button type="button" className="button button--quiet" onClick={onCancel}>
          점검 그만두기
        </button>
      </div>
    </section>
  );
}

/**
 * 올린 문서를 작게 보여주고, 위아래로 지나가는 선으로 "읽는 중"임을 표시합니다.
 * 사진은 첫 장, PDF는 첫 쪽, 글은 앞부분을 보여줍니다. 모두 브라우저 안에서만 그립니다.
 */
function DocumentPreview({ input }: { input: AnalysisInput | null }) {
  const [url, setUrl] = useState<string | null>(null);
  const files = input?.kind === 'files' ? input.files : [];
  const first = files[0] ?? null;

  useEffect(() => {
    if (!first) return;
    let cancelled = false;
    let created: string | null = null;
    const show = (file: File) => {
      if (cancelled) return;
      created = URL.createObjectURL(file);
      setUrl(created);
    };
    if (first.type.startsWith('image/')) show(first);
    else if (isPdfFile(first)) {
      renderPdfPages(first, 1)
        .then((rendered) => rendered.files[0] && show(rendered.files[0]))
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [first]);

  if (!input) return null;

  return (
    <figure className="waiting__preview">
      <div className="waiting__paper">
        {input.kind === 'text' ? (
          <p className="waiting__text">{input.text.slice(0, 600)}</p>
        ) : url ? (
          <img src={url} alt="맡긴 문서 첫 장" />
        ) : (
          <p className="waiting__text meta">문서를 불러오고 있어요…</p>
        )}
        <span className="waiting__scan" aria-hidden="true" />
      </div>
      <figcaption className="meta">
        {input.kind === 'text'
          ? `붙여넣은 글 ${input.text.length.toLocaleString('ko-KR')}자`
          : first && isPdfFile(first)
            ? `${first.name}`
            : `사진 ${files.length}장`}
      </figcaption>
    </figure>
  );
}
