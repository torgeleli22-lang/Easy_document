import { isMockMode } from '@/lib/client';

/** 실제 AI가 연결되지 않은 상태에서 결과를 진짜 분석으로 오해하지 않게 합니다 */
export function TrialBanner() {
  if (!isMockMode) return null;
  return (
    <div className="trial-banner" role="note">
      <div className="container trial-banner__inner">
        <strong className="trial-banner__label">체험판</strong>
        <span>
          아직 실제 AI 분석이 연결되지 않았어요. 어떤 문서를 올려도 <b>예시 결과</b>가 나옵니다. 실제 문서 내용은
          어디에도 보내지 않아요.
        </span>
      </div>
    </div>
  );
}
