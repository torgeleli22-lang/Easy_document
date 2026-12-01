import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitIntoPassages } from '../src/core/passages';
import {
  attachPassageNotes,
  fullTextOf,
  normalizeKeyPoints,
  normalizeResult,
  normalizeTables,
  normalizeTranscribedPassages,
} from '../src/core/validate';
import { verifyEvidence } from '../src/core/verify';
import { NOT_FOUND_ANSWER, ORIGINAL_ONLY_ANSWER, normalizeAnswer } from '../src/core/ask';

test('빈 줄로 문단을 나누고 순서대로 id를 붙인다', () => {
  const passages = splitIntoPassages('제1조 목적\n이 계약은…\n\n\n제2조 임금\r\n월 250만 원');
  assert.deepEqual(
    passages.map((passage) => [passage.id, passage.order]),
    [
      ['p1', 1],
      ['p2', 2],
    ],
  );
  assert.equal(passages[1].text, '제2조 임금\n월 250만 원');
});

test('빈 줄이 없는 글은 줄 단위로 나눈다', () => {
  assert.equal(splitIntoPassages('첫째 줄\n둘째 줄\n셋째 줄').length, 3);
  assert.equal(splitIntoPassages('   ').length, 0);
});

const passages = [
  { id: 'p1', text: '근로시간은 09:00부터 18:00까지로 한다.', order: 1 },
  { id: 'p2', text: '임금은 매월 25일에 지급한다.', order: 2 },
];

const base = {
  doc_type: '근로계약서',
  category: 'contract' as const,
  confidence: 0.9,
  candidates: [],
  summary: '요약',
  keywords: [],
  needs_expert: false,
  specialization_hint: false,
};

test('인용이 없는 항목은 빼고, 구간을 잘못 짚은 항목은 고친다', () => {
  const { result, report } = verifyEvidence(
    {
      ...base,
      tasks: [],
      terms: [
        { original: '임금', easy: '월급', evidence: '매월 25일에  지급한다', passage_id: 'p1' },
        { original: '수습', easy: '연습 기간', evidence: '수습 기간은 3개월', passage_id: 'p1' },
      ],
      warnings: [
        { level: 'low', text: '사본 받기', evidence: '', passage_id: 'p9', source_kind: 'general_guide' },
      ],
    },
    passages,
  );
  assert.equal(result.terms.length, 1);
  assert.equal(result.terms[0].passage_id, 'p2');
  assert.deepEqual(report, { dropped: 1, relinked: 1 });
  assert.equal(result.warnings[0].passage_id, null);
});

test('두 구간에 걸친 인용은 남긴다', () => {
  const { result } = verifyEvidence(
    {
      ...base,
      tasks: [],
      terms: [{ original: 'x', easy: 'y', evidence: '18:00까지로 한다. 임금은', passage_id: 'p1' }],
      warnings: [],
    },
    passages,
  );
  assert.equal(result.terms.length, 1);
});

test('모델 출력의 잘못된 값을 스키마에 맞게 고친다', () => {
  const result = normalizeResult({
    summary: ' 요약 ',
    category: 'weird',
    confidence: 3,
    tasks: [
      { action: '서명', deadline: '다음 주', deadline_kind: 'explicit', evidence: 'a', passage_id: '' },
      { action: '', deadline: null },
    ],
    warnings: [{ text: '확인', level: 'critical' }],
  });
  assert.equal(result.category, 'unknown');
  assert.equal(result.confidence, 1);
  assert.equal(result.tasks.length, 1);
  assert.equal(result.tasks[0].deadline, null);
  assert.equal(result.tasks[0].deadline_kind, 'unclear');
  assert.equal(result.tasks[0].passage_id, null);
  assert.equal(result.warnings[0].level, 'medium');
  assert.equal(result.doc_type, '문서');
});

test('요약이 없으면 오류', () => {
  assert.throws(() => normalizeResult({ tasks: [] }));
});

test('옮겨 적은 원문의 빈 구간을 버리고 겹치는 id를 새로 붙인다', () => {
  const result = normalizeTranscribedPassages(
    {
      passages: [
        { id: 'p1', text: '가', easy: '풀이', image_index: 0, top: 0.1, bottom: 0.2 },
        { id: 'p1', text: '나', image_index: 5, top: 0.1, bottom: 0.2 },
        { id: 'p3', text: ' ' },
      ],
    },
    2,
  );
  assert.deepEqual(
    result.map((passage) => passage.id),
    ['p1', 'p2'],
  );
  assert.equal(result[0].easy, '풀이');
  assert.deepEqual(result[0].region, { image_index: 0, top: 0.1, bottom: 0.2 });
  // 없는 사진 번호를 가리키면 위치를 버립니다.
  assert.equal(result[1].region, null);
  assert.equal('easy' in result[1], false);
});

test('글 입력의 구간별 풀이를 id로 붙인다', () => {
  const result = attachPassageNotes(
    { passage_notes: [{ id: 'p2', easy: '25일에 월급을 받아요' }, { id: 'p9', easy: '없는 구간' }] },
    passages,
  );
  assert.equal(result[0].easy, undefined);
  assert.equal(result[1].easy, '25일에 월급을 받아요');
});

test('핵심어는 겹치는 것과 빈 값을 빼고 8개까지 남긴다', () => {
  const result = normalizeResult({
    summary: '요약',
    keywords: ['교무처', ' 교무처 ', '', 7, 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
  });
  assert.deepEqual(result.keywords, ['교무처', 'a', 'b', 'c', 'd', 'e', 'f', 'g']);
  assert.deepEqual(normalizeResult({ summary: '요약' }).keywords, []);
});

test('확신도가 낮을 때만 종류 후보를 남기고, 이상한 값은 고친다', () => {
  const candidates = [
    { doc_type: '안내문', category: 'notice' },
    { doc_type: '안내문', category: 'notice' },
    { doc_type: '설명서', category: 'manual' },
    { doc_type: '', category: 'contract' },
  ];
  const low = normalizeResult({ summary: '요약', confidence: 0.4, candidates });
  assert.deepEqual(low.candidates, [
    { doc_type: '안내문', category: 'notice' },
    { doc_type: '설명서', category: 'unknown' },
  ]);
  const high = normalizeResult({ summary: '요약', confidence: 0.95, candidates });
  assert.deepEqual(high.candidates, []);
  // 후보가 아예 없어도 오류가 아니라 빈 배열입니다
  assert.deepEqual(normalizeResult({ summary: '요약', confidence: 0.3 }).candidates, []);
});

test('전체 글은 구간 순서대로 잇는다', () => {
  const text = fullTextOf([
    { id: 'p2', text: '둘째 문단', order: 2 },
    { id: 'p1', text: '첫째 문단', order: 1 },
  ]);
  assert.equal(text, '첫째 문단\n\n둘째 문단');
});

test('표로 정리: 칸 수를 열에 맞추고 빈 행과 열이 하나뿐인 표는 뺀다', () => {
  const tables = normalizeTables([
    {
      title: '지원구간 개편',
      columns: ['현행 구간', '개편 구간', '1유형'],
      rows: [['1구간', '가', 600], ['10구간'], ['', '', ''], 'bad'],
      note: '단위: 원',
      passage_id: 'p3',
    },
    { title: '한 열', columns: ['구분'], rows: [['a']], note: '', passage_id: null },
  ]);
  assert.equal(tables.length, 1);
  assert.deepEqual(tables[0].rows, [
    ['1구간', '가', '600'],
    ['10구간', '-', '-'],
  ]);
});

test('핵심 정리: 빈 줄과 겹치는 줄을 뺀다', () => {
  const points = normalizeKeyPoints([
    { text: '구간이 5개로 줄어요', passage_id: 'p2' },
    { text: '구간이 5개로 줄어요', passage_id: null },
    { text: '  ', passage_id: null },
  ]);
  assert.deepEqual(points, [{ text: '구간이 5개로 줄어요', passage_id: 'p2' }]);
});

test('핵심 정리·표가 없는 구간을 가리키면 연결만 끊는다', () => {
  const passages = [{ id: 'p1', text: '본문', order: 1 }];
  const base = normalizeResult({ summary: '요약', confidence: 0.9 });
  const { result } = verifyEvidence(
    {
      ...base,
      key_points: [{ text: 'a', passage_id: 'p9' }],
      tables: [{ title: 't', columns: ['a', 'b'], rows: [['1', '2']], note: '', passage_id: 'p1' }],
    },
    passages,
  );
  assert.equal(result.key_points?.[0].passage_id, null);
  assert.equal(result.tables?.[0].passage_id, 'p1');
});

test('질문 답: 원문에 없는 근거는 빼고, 구간을 잘못 짚은 근거는 고친다', () => {
  const passages = [
    { id: 'p1', text: '가. 개편 내용: 10개 구간 → 5개 구간' },
    { id: 'p2', text: '현행 | 1유형 | 600 | 440' },
  ];
  const answer = normalizeAnswer(
    {
      found: true,
      answer: '440이에요',
      citations: [
        { passage_id: 'p1', quote: '1유형 | 600 | 440' },
        { passage_id: 'p2', quote: '지어낸 구절' },
        { passage_id: 'p2', quote: '600 | 440' },
      ],
      follow_ups: ['a', '', 'b', 'c', 'd'],
    },
    passages,
  );
  assert.deepEqual(answer.citations, [{ passage_id: 'p2', quote: '1유형 | 600 | 440' }]);
  assert.deepEqual(answer.follow_ups, ['a', 'b', 'c']);
  const missing = normalizeAnswer({ found: false, answer: '문서에 없어요', citations: [{ passage_id: 'p1', quote: '개편' }] }, passages);
  assert.deepEqual(missing.citations, []);
});

test('질문 답: 문서에 없는 숫자가 섞이면 AI 글을 버리고 원문만, 근거가 없으면 찾지 못함', () => {
  const passages = [{ id: 'd1-p1', text: '결과보고서는 2026. 12. 10.(목)까지 제출. 지원금 600' }];
  const ok = normalizeAnswer(
    { found: true, answer: '2026년 12월 10일까지 내야 해요.', citations: [{ passage_id: 'd1-p1', quote: '2026. 12. 10.(목)까지' }] },
    passages,
  );
  assert.equal(ok.answer, '2026년 12월 10일까지 내야 해요.');
  const invented = normalizeAnswer(
    { found: true, answer: '12월 15일까지 700원을 받아요.', citations: [{ passage_id: 'd1-p1', quote: '지원금 600' }] },
    passages,
  );
  assert.equal(invented.answer, ORIGINAL_ONLY_ANSWER);
  assert.equal(invented.citations.length, 1);
  // 질문에 사용자가 적은 숫자는 괜찮음
  const fromQuestion = normalizeAnswer(
    { found: true, answer: '4구간은 600이에요.', citations: [{ passage_id: 'd1-p1', quote: '지원금 600' }] },
    passages,
    '4구간은 얼마?',
  );
  assert.equal(fromQuestion.answer, '4구간은 600이에요.');
  const noProof = normalizeAnswer({ found: true, answer: '있어요.', citations: [{ passage_id: 'd1-p1', quote: '없는 구절' }] }, passages);
  assert.deepEqual([noProof.found, noProof.answer], [false, NOT_FOUND_ANSWER]);
});
