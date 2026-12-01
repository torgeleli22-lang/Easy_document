/**
 * 질문에 관련 있는 원문 구간 고르기 (RAG의 "찾기" 단계, 브라우저 안에서).
 *
 * 문서 여러 개를 골라 물으면 원문 전체가 AI 한 번에 보내기엔 길 수 있습니다.
 * 그래서 질문과 겹치는 낱말이 많은 구간부터 정해진 분량만큼 골라 보냅니다.
 *
 * - 한국어는 조사·어미가 붙어 낱말이 그대로 겹치지 않으므로(지침이/지침은), 글자 두 개씩 묶은 조각(바이그램)으로 비교합니다.
 * - 점수는 BM25(검색 엔진에서 널리 쓰는 방식)로 매겨, 드문 조각이 겹칠수록 높게 봅니다.
 * - 분량 안에 다 들어가면 고르지 않고 모두 보냅니다. 남는 분량은 점수가 0인 구간도 문서 순서대로 채웁니다
 *   (같은 뜻의 다른 말로 적힌 구간을 놓치지 않게).
 * - 서버로 보내는 것은 고른 구간뿐이고, 의미 검색(임베딩)은 서버 저장이 생긴 뒤에 검토합니다.
 */

export interface RetrievablePassage {
  id: string;
  text: string;
  order: number;
}

/** 한 번에 보내는 원문 분량 (글자 수). 서버 한도(45,000자)보다 넉넉히 작게 잡아 입력 비용을 묶습니다 */
export const RETRIEVAL_BUDGET = 30000;

const K1 = 1.2;
const B = 0.75;

function grams(text: string): string[] {
  const words = text.toLowerCase().match(/[가-힣a-z0-9]+/g) ?? [];
  return words.flatMap((word) => {
    if (word.length < 2) return [word];
    const result: string[] = [];
    for (let index = 0; index < word.length - 1; index += 1) result.push(word.slice(index, index + 2));
    return result;
  });
}

/** 질문과의 관련도 (높을수록 관련 있음) */
export function scorePassages(passages: RetrievablePassage[], query: string): Map<string, number> {
  const terms = [...new Set(grams(query))];
  const docs = passages.map((passage) => {
    const counts = new Map<string, number>();
    for (const gram of grams(passage.text)) counts.set(gram, (counts.get(gram) ?? 0) + 1);
    return { id: passage.id, counts, length: [...counts.values()].reduce((sum, count) => sum + count, 0) };
  });
  const average = docs.reduce((sum, doc) => sum + doc.length, 0) / Math.max(1, docs.length);
  const idf = new Map(
    terms.map((term) => {
      const having = docs.filter((doc) => doc.counts.has(term)).length;
      return [term, Math.log(1 + (docs.length - having + 0.5) / (having + 0.5))];
    }),
  );
  return new Map(
    docs.map((doc) => [
      doc.id,
      terms.reduce((sum, term) => {
        const count = doc.counts.get(term) ?? 0;
        if (!count) return sum;
        return sum + idf.get(term)! * ((count * (K1 + 1)) / (count + K1 * (1 - B + (B * doc.length) / (average || 1))));
      }, 0),
    ]),
  );
}

/** 분량 안에서 보낼 구간을 고릅니다. 돌려줄 때는 원래 순서(문서 → 구간 순서)를 지킵니다 */
export function selectPassages<T extends RetrievablePassage>(passages: T[], query: string, budget = RETRIEVAL_BUDGET): T[] {
  const total = passages.reduce((sum, passage) => sum + passage.text.length, 0);
  if (total <= budget) return passages;

  const scores = scorePassages(passages, query);
  const ranked = passages
    .map((passage, position) => ({ passage, position, score: scores.get(passage.id) ?? 0 }))
    .sort((a, b) => b.score - a.score || a.position - b.position);

  const chosen = new Set<number>();
  let used = 0;
  for (const item of ranked) {
    if (used + item.passage.text.length > budget) continue;
    chosen.add(item.position);
    used += item.passage.text.length;
  }
  return passages.filter((_, position) => chosen.has(position));
}
