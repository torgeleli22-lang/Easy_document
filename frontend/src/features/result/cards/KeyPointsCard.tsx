import type { KeyPoint } from '@shared/schemas/result';
import './summary.css';

interface Props {
  points: KeyPoint[];
  /** 원문 구간이 있는 줄을 누르면 그 부분 풀이로 이동합니다 */
  onSelect?: (passageId: string) => void;
}

/**
 * 핵심 정리. 원문을 줄줄이 옮기는 대신 "무엇이·누구에게·얼마나·언제부터"를
 * 숫자와 함께 몇 줄로 정리해, 문서를 다 읽지 않아도 알맹이를 알 수 있게 합니다.
 */
export function KeyPointsCard({ points, onSelect }: Props) {
  return (
    <ul className="key-points">
      {points.map((point, index) => (
        <li key={index} className="key-points__item">
          <span>{point.text}</span>
          {point.passage_id && onSelect && (
            <button
              type="button"
              className="key-points__link"
              onClick={() => onSelect(point.passage_id!)}
            >
              원문 보기
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
