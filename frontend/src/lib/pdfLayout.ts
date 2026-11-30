/**
 * PDF 글자 조각을 줄 → 문단으로 다시 짜 맞춥니다 (PDF.js 없이도 시험할 수 있게 떼어 둔 순수 로직).
 *
 * PDF 안의 글자는 "어디에 무슨 글자를 찍어라"는 조각들이라, 그대로 이어 붙이면 표의 칸이 뒤섞입니다.
 *   1. 세로 위치가 같은 조각끼리 한 줄로 묶고(위 → 아래), 한 줄 안에서는 왼쪽 → 오른쪽으로 놓습니다.
 *      조각 사이가 글자 하나 이상 벌어져 있으면 표의 칸이 나뉜 것으로 보고 " | "를 넣습니다.
 *   2. 줄을 문단으로 묶습니다. 서버는 빈 줄로 원문 구간을 나누므로, 문단 단위로 빈 줄을 넣어 보냅니다.
 *      줄마다 끊으면 구간이 너무 많아져 AI가 써야 할 구간별 풀이(=출력 비용·시간)가 늘어납니다.
 *   3. 문단마다 쪽 안의 위치(위·아래)를 기억해 두었다가, 결과 화면에서 원본 위에 위치를 표시하는 데 씁니다.
 *
 * 좌표는 PDF.js 화면 좌표(배율 1, 왼쪽 위가 0, 아래로 갈수록 커짐)를 씁니다.
 */

export interface TextPiece {
  str: string;
  x: number;
  /** 글자 기준선의 세로 위치 (위에서부터) */
  baseline: number;
  width: number;
  /** 글자 크기 */
  size: number;
}

export interface Line {
  text: string;
  top: number;
  bottom: number;
  size: number;
  /** 칸이 나뉜 줄(표의 한 행으로 보이는 줄)인지 */
  table: boolean;
}

export interface Paragraph {
  text: string;
  /** 쪽 높이를 1로 볼 때의 위·아래 위치 */
  top: number;
  bottom: number;
}

const COLUMN_SEPARATOR = ' | ';

/** 같은 줄로 보는 세로 차이 (글자 크기 대비) */
const SAME_LINE_RATIO = 0.5;
/** 이만큼(글자 크기 대비) 벌어지면 띄어쓰기 */
const SPACE_GAP_RATIO = 0.2;
/** 이만큼(글자 크기 대비) 벌어지면 표의 다른 칸. 낱말 사이 띄어쓰기는 보통 0.3 안팎, 양쪽 맞춤으로 늘어나도 0.6 정도입니다 */
const COLUMN_GAP_RATIO = 1.0;
/** 줄 사이가 이만큼(글자 크기 대비) 벌어지면 새 문단. 보통 줄 간격(160%)이면 0.45 정도입니다 */
const PARAGRAPH_GAP_RATIO = 0.9;
/** 표 한 덩어리를 한 구간으로 묶는 최대 줄 수. 긴 표는 나눠서 풀이가 너무 길어지지 않게 합니다 */
const MAX_TABLE_LINES = 12;
/** 표 바로 위아래의 이 길이 이하 줄은 표의 일부(합쳐진 칸 이름 등)로 봅니다 */
const TABLE_FRAGMENT_MAX_CHARS = 15;
/** 표의 일부로 볼 만큼 가까운 줄 간격 (글자 크기 대비) */
const TABLE_FRAGMENT_GAP_RATIO = 1.5;
/** 표가 있는 쪽으로 보는 기준 (칸이 나뉜 줄 수) */
const TABLE_PAGE_MIN_LINES = 3;
/** 글자가 이보다 적은 쪽은 스캔본(글자가 그림)으로 봅니다. 쪽 번호 정도만 있는 경우도 포함합니다 */
const MIN_CHARS_PER_PAGE = 20;

/** 공문·계약서에서 새 항목이 시작되는 표시 (1. 가. (1) ① - ※ 제1조 …) */
const ITEM_START = /^(\d{1,2}[.)]|[가-하][.)]|\(\d{1,2}\)|\([가-하]\)|[①-⑳]|[-•▪○●□■※*▶▷]|제\s*\d+\s*조)/;

/** 쪽 하나의 조각들을 줄 목록으로 */
export function layoutLines(pieces: TextPiece[]): Line[] {
  const visible = pieces.filter((piece) => piece.str.trim() !== '' && piece.size > 0);
  const sorted = [...visible].sort((a, b) => a.baseline - b.baseline || a.x - b.x);

  const rows: TextPiece[][] = [];
  for (const piece of sorted) {
    const row = rows[rows.length - 1];
    const anchor = row?.[0];
    if (anchor && Math.abs(anchor.baseline - piece.baseline) <= Math.max(anchor.size, piece.size) * SAME_LINE_RATIO) {
      row.push(piece);
    } else {
      rows.push([piece]);
    }
  }

  return rows.map((row) => {
    const ordered = [...row].sort((a, b) => a.x - b.x);
    let text = '';
    let table = false;
    let previous: TextPiece | null = null;
    for (const piece of ordered) {
      if (previous) {
        const gap = piece.x - (previous.x + previous.width);
        const size = Math.max(previous.size, piece.size);
        if (gap >= size * COLUMN_GAP_RATIO) {
          text += COLUMN_SEPARATOR;
          table = true;
        } else if (gap >= size * SPACE_GAP_RATIO && !text.endsWith(' ') && !piece.str.startsWith(' ')) {
          text += ' ';
        }
      }
      text += piece.str;
      previous = piece;
    }
    const size = Math.max(...row.map((piece) => piece.size));
    const baseline = Math.max(...row.map((piece) => piece.baseline));
    const top = Math.min(...row.map((piece) => piece.baseline - piece.size));
    return { text: text.replace(/[ \t]+/g, ' ').trim(), top, bottom: baseline + size * 0.25, size, table };
  });
}

/** 줄을 문단(=서버가 나눌 원문 구간)으로 묶습니다. pageHeight로 위치를 0~1로 바꿉니다 */
export function layoutParagraphs(source: Line[], pageHeight: number): Paragraph[] {
  const lines = absorbTableFragments(source.filter((line) => line.text));
  const groups: Line[][] = [];
  for (const line of lines) {
    if (!line.text) continue;
    const group = groups[groups.length - 1];
    const previous = group?.[group.length - 1];
    const startsNew =
      !previous ||
      previous.table !== line.table ||
      line.top - previous.bottom > Math.max(previous.size, line.size) * PARAGRAPH_GAP_RATIO * (line.table ? 2 : 1) ||
      (line.table ? group.length >= MAX_TABLE_LINES : ITEM_START.test(line.text));
    if (startsNew) groups.push([line]);
    else group.push(line);
  }

  const clamp = (value: number) => Math.min(1, Math.max(0, value / pageHeight));
  return groups.map((group) => ({
    text: group.map((line) => line.text).join('\n'),
    top: clamp(group[0].top),
    bottom: clamp(group[group.length - 1].bottom),
  }));
}

/**
 * 표 속의 짧은 줄(여러 행에 걸친 "회의비", 두 줄로 쓴 "기초 / 차상위" 같은 칸)은 칸 구분이 없어
 * 보통 줄로 읽힙니다. 그대로 두면 표가 여러 구간으로 쪼개지므로, 표 줄에 바짝 붙은 짧은 줄은 표로 봅니다.
 */
function absorbTableFragments(lines: Line[]): Line[] {
  const result = lines.map((line) => ({ ...line }));
  const near = (a: Line, b: Line) =>
    Math.abs(b.top - a.bottom) <= Math.max(a.size, b.size) * TABLE_FRAGMENT_GAP_RATIO ||
    Math.abs(a.top - b.bottom) <= Math.max(a.size, b.size) * TABLE_FRAGMENT_GAP_RATIO;
  const isFragment = (line: Line) =>
    !line.table && line.text.replace(/\s/g, '').length <= TABLE_FRAGMENT_MAX_CHARS && !ITEM_START.test(line.text);

  // 표에 붙은 짧은 줄이 또 다른 짧은 줄과 붙어 있을 수 있어 몇 번 되풀이합니다.
  for (let round = 0; round < 3; round += 1) {
    let changed = false;
    result.forEach((line, index) => {
      if (!isFragment(line)) return;
      const neighbors = [result[index - 1], result[index + 1]].filter(Boolean);
      if (neighbors.some((neighbor) => neighbor.table && near(line, neighbor))) {
        line.table = true;
        changed = true;
      }
    });
    if (!changed) break;
  }
  return result;
}

export function isTextless(lines: Line[]): boolean {
  return lines.map((line) => line.text).join('').replace(/\s/g, '').length < MIN_CHARS_PER_PAGE;
}

/** 표가 있는 쪽인지. 이런 쪽만 그림으로 함께 보내 AI가 표 모양(합쳐진 칸 등)을 보게 합니다 */
export function isTablePage(lines: Line[]): boolean {
  return lines.filter((line) => line.table).length >= TABLE_PAGE_MIN_LINES;
}

/** PDF 안의 위치를 기억한 문단 */
export interface LocatedParagraph extends Paragraph {
  /** 몇 번째 쪽인지 (0부터) */
  page: number;
}

const squash = (text: string) => text.replace(/\s+/g, '');

/**
 * 서버가 돌려준 원문 구간에 PDF 속 위치를 붙입니다.
 * 서버는 보낸 글을 빈 줄(=문단)로 나누므로 보통 문단과 하나씩 맞고, 앞에서부터 차례로 찾습니다.
 */
export function locatePassages<T extends { text: string; order: number }>(
  passages: T[],
  paragraphs: LocatedParagraph[],
): (T & { region: { image_index: number; top: number; bottom: number } | null })[] {
  const keys = paragraphs.map((paragraph) => squash(paragraph.text));
  let cursor = 0;
  return [...passages]
    .sort((a, b) => a.order - b.order)
    .map((passage) => {
      const needle = squash(passage.text);
      const match = (index: number) => keys[index] && (keys[index].includes(needle) || needle.includes(keys[index]));
      let found = -1;
      for (let index = cursor; index < keys.length && found < 0; index += 1) if (match(index)) found = index;
      for (let index = 0; index < cursor && found < 0; index += 1) if (match(index)) found = index;
      if (found < 0 || !needle) return { ...passage, region: null };
      cursor = found + 1;
      const { page, top, bottom } = paragraphs[found];
      return { ...passage, region: { image_index: page, top, bottom } };
    });
}
