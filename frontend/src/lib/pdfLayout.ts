/**
 * PDF 글자 조각을 줄과 칸으로 다시 짜 맞춥니다 (PDF.js 없이도 시험할 수 있게 떼어 둔 순수 로직).
 *
 * PDF 안의 글자는 "어디에 무슨 글자를 찍어라"는 조각들이라, 그대로 이어 붙이면 표의 칸이 뒤섞입니다.
 * 그래서 조각의 위치를 보고
 *   - 세로 위치가 같은 조각끼리 한 줄로 묶고(위 → 아래),
 *   - 한 줄 안에서는 왼쪽 → 오른쪽으로 놓되,
 *   - 조각 사이가 글자 두 개 이상 벌어져 있으면 표의 칸이 나뉜 것으로 보고 " | "를 넣습니다.
 * 결과는 "항목 | 금액 | 비고"처럼 칸이 구분된 줄이 되어, AI가 표를 행과 열로 읽을 수 있습니다.
 */

export interface TextPiece {
  str: string;
  /** 왼쪽 아래 x (PDF 좌표, 오른쪽으로 커짐) */
  x: number;
  /** 글자 기준선 y (PDF 좌표, 위로 커짐) */
  y: number;
  width: number;
  /** 글자 크기 */
  size: number;
}

export const COLUMN_SEPARATOR = ' | ';

/** 같은 줄로 보는 세로 차이 (글자 크기 대비) */
const SAME_LINE_RATIO = 0.5;
/** 이만큼(글자 크기 대비) 벌어지면 띄어쓰기 */
const SPACE_GAP_RATIO = 0.2;
/** 이만큼(글자 크기 대비) 벌어지면 표의 다른 칸. 낱말 사이 띄어쓰기는 보통 0.3 안팎, 양쪽 맞춤으로 늘어나도 0.6 정도입니다 */
const COLUMN_GAP_RATIO = 1.0;

/** 페이지 하나의 조각들을 줄 목록으로 */
export function layoutLines(pieces: TextPiece[]): string[] {
  const visible = pieces.filter((piece) => piece.str.trim() !== '' && piece.size > 0);
  // 위에서 아래로, 같은 높이면 왼쪽부터
  const sorted = [...visible].sort((a, b) => b.y - a.y || a.x - b.x);

  const rows: TextPiece[][] = [];
  for (const piece of sorted) {
    const row = rows[rows.length - 1];
    const anchor = row?.[0];
    if (anchor && Math.abs(anchor.y - piece.y) <= Math.max(anchor.size, piece.size) * SAME_LINE_RATIO) {
      row.push(piece);
    } else {
      rows.push([piece]);
    }
  }

  return rows.map((row) => {
    const ordered = [...row].sort((a, b) => a.x - b.x);
    let line = '';
    let previous: TextPiece | null = null;
    for (const piece of ordered) {
      if (previous) {
        const gap = piece.x - (previous.x + previous.width);
        const size = Math.max(previous.size, piece.size);
        if (gap >= size * COLUMN_GAP_RATIO) line += COLUMN_SEPARATOR;
        else if (gap >= size * SPACE_GAP_RATIO && !line.endsWith(' ') && !piece.str.startsWith(' ')) line += ' ';
      }
      line += piece.str;
      previous = piece;
    }
    return line.replace(/[ \t]+/g, ' ').trim();
  });
}

/** 칸이 나뉜 줄 비율. 표가 많은 문서인지 가늠하는 데 씁니다 */
export function tableLineRatio(lines: string[]): { tableLines: number; ratio: number } {
  const nonEmpty = lines.filter((line) => line.trim() !== '');
  const tableLines = nonEmpty.filter((line) => line.includes(COLUMN_SEPARATOR)).length;
  return { tableLines, ratio: nonEmpty.length === 0 ? 0 : tableLines / nonEmpty.length };
}

/** 글자 층이 사실상 없는 쪽(스캔본)인지. 쪽 번호 정도만 있는 경우도 포함합니다 */
export function isTextless(lines: string[]): boolean {
  return lines.join('').replace(/\s/g, '').length < MIN_CHARS_PER_PAGE;
}

const MIN_CHARS_PER_PAGE = 20;
