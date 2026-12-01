import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AnalysisResult } from '../../shared/schemas/result';
import { AnalysisError } from '../src/core/errors';
import { STALE_AFTER_MS, decodeResult, encodeJson, encodeResult, seoulDate, toView, type JobRecord } from '../src/core/jobs';
import { MAX_TEXT_LENGTH, parseAnalyzeRequest } from '../src/core/requests';

const result: AnalysisResult = {
  doc_type: '학과 공문',
  category: 'notice',
  confidence: 0.9,
  candidates: [],
  summary: '요약',
  keywords: ['교무처'],
  full_text: '첫째\n\n둘째',
  passages: [
    { id: 'p2', text: '둘째', order: 2 },
    { id: 'p1', text: '첫째', order: 1, easy: '쉬운 말' },
  ],
  tasks: [],
  terms: [],
  warnings: [],
  needs_expert: false,
  specialization_hint: false,
};

const throwsCode = (fn: () => unknown, code: string) =>
  assert.throws(fn, (error: unknown) => error instanceof AnalysisError && error.code === code);

test('글 요청: 빈 글과 너무 긴 글을 막고, 종류 힌트는 다듬는다', () => {
  throwsCode(() => parseAnalyzeRequest({ kind: 'text', text: '   ' }), 'bad_request');
  throwsCode(() => parseAnalyzeRequest({ kind: 'text', text: 'a'.repeat(MAX_TEXT_LENGTH + 1) }), 'too_large');
  assert.deepEqual(parseAnalyzeRequest({ kind: 'text', text: '본문', doc_type_hint: '  공문\n안내 ' }), {
    kind: 'text',
    text: '본문',
    docTypeHint: '공문 안내',
  });
  assert.equal('docTypeHint' in parseAnalyzeRequest({ kind: 'text', text: '본문', doc_type_hint: ' ' }), false);
  const long = parseAnalyzeRequest({ kind: 'text', text: '본문', doc_type_hint: '가'.repeat(100) });
  assert.equal(long.docTypeHint?.length, 40);
});

test('사진 요청: 업로드 id 형식과 장수를 확인한다', () => {
  const uploadId = '0b6f1c1e-5d2a-4c3b-9a7e-1f2e3d4c5b6a';
  assert.deepEqual(parseAnalyzeRequest({ kind: 'images', uploadId, count: 3 }), { kind: 'images', uploadId, count: 3 });
  throwsCode(() => parseAnalyzeRequest({ kind: 'images', uploadId: '../etc', count: 1 }), 'bad_request');
  throwsCode(() => parseAnalyzeRequest({ kind: 'images', uploadId, count: 0 }), 'bad_request');
  throwsCode(() => parseAnalyzeRequest({ kind: 'images', uploadId, count: 11 }), 'bad_request');
  throwsCode(() => parseAnalyzeRequest({ kind: 'pdf' }), 'bad_request');
});

test('결과는 압축해 저장하고, 꺼낼 때 전체 글을 구간 순서대로 다시 만든다', () => {
  const encoded = encodeResult(result);
  assert.ok(encoded.length > 0);
  assert.ok(!Buffer.from(encoded).toString('utf8').includes('full_text'));
  assert.deepEqual(decodeResult(encoded), result);
});

test('작업 상태: 끝난 작업은 결과를, 너무 오래 멈춘 작업은 시간 초과 실패를 보여준다', () => {
  const now = 1_800_000_000_000;
  const base: JobRecord = { id: 'x', status: 'running', createdAt: now, updatedAt: now };
  assert.deepEqual(toView(base, now + 1000), { status: 'running' });
  assert.equal(toView(base, now + STALE_AFTER_MS + 1).error?.code, 'timeout');
  assert.deepEqual(toView({ ...base, status: 'done', result: encodeResult(result) }, now).result, result);
  const failed = toView({ ...base, status: 'failed', error: { code: 'refused', message: '안 돼요' } }, now);
  assert.deepEqual(failed, { status: 'failed', error: { code: 'refused', message: '안 돼요' } });
  // 끝난 작업은 오래돼도 결과를 그대로 보여준다
  assert.equal(toView({ ...base, status: 'done', result: encodeResult(result) }, now + STALE_AFTER_MS * 2).status, 'done');
});

test('하루 분석 횟수는 한국 시간 날짜로 센다', () => {
  // 2026-11-29 15:30 UTC = 2026-11-30 00:30 KST
  assert.equal(seoulDate(Date.UTC(2026, 10, 29, 15, 30)), '2026-11-30');
  assert.equal(seoulDate(Date.UTC(2026, 10, 29, 14, 59)), '2026-11-29');
});

test('PDF 요청: 글과 그림 쪽 정보가 맞아야 받는다', () => {
  const uploadId = '0b6f1c1e-5d2a-4c3b-9a7e-1f2e3d4c5b6a';
  assert.deepEqual(parseAnalyzeRequest({ kind: 'pdf', text: '본문', uploadId, count: 2, pages: [1, 3] }), {
    kind: 'pdf',
    text: '본문',
    uploadId,
    count: 2,
    pages: [1, 3],
  });
  throwsCode(() => parseAnalyzeRequest({ kind: 'pdf', text: '본문', uploadId, count: 2, pages: [1] }), 'bad_request');
  throwsCode(() => parseAnalyzeRequest({ kind: 'pdf', text: '본문', uploadId, count: 1, pages: [0] }), 'bad_request');
  throwsCode(() => parseAnalyzeRequest({ kind: 'pdf', text: ' ', uploadId, count: 1, pages: [1] }), 'bad_request');
});

test('질문 요청: 질문·원문 구간을 확인하고 표·이전 대화는 다듬는다', () => {
  const passages = [{ id: 'p1', text: '1~3구간 600' }];
  const parsed = parseAnalyzeRequest({
    kind: 'question',
    question: ' 4구간은 얼마? ',
    doc_type: '안내문',
    passages,
    tables: [{ title: '표', columns: ['a', 'b'], rows: [['1', '2']], note: '', passage_id: 'p1' }],
    history: [{ question: 'q', answer: 'a' }, { question: '', answer: 'x' }],
  });
  assert.equal(parsed.kind, 'question');
  if (parsed.kind !== 'question') return;
  assert.equal(parsed.question, '4구간은 얼마?');
  assert.equal(parsed.tables[0].passage_id, null);
  assert.equal(parsed.history.length, 1);
  throwsCode(() => parseAnalyzeRequest({ kind: 'question', question: ' ', passages }), 'bad_request');
  throwsCode(() => parseAnalyzeRequest({ kind: 'question', question: 'a'.repeat(301), passages }), 'too_large');
  throwsCode(() => parseAnalyzeRequest({ kind: 'question', question: 'q', passages: [{ id: '../x', text: 'a' }] }), 'bad_request');
  throwsCode(() => parseAnalyzeRequest({ kind: 'question', question: 'q', passages: [] }), 'bad_request');
});

test('회신 요청: 받는 사람·형식은 정해진 값만, 날짜는 YYYY-MM-DD만 남긴다', () => {
  const parsed = parseAnalyzeRequest({
    kind: 'reply',
    summary: '요약',
    audience: 'professor',
    format: 'email',
    tasks: [{ action: '제출', deadline: '2026-12-10' }, { action: '확인', deadline: '내일' }],
  });
  assert.equal(parsed.kind, 'reply');
  if (parsed.kind !== 'reply') return;
  assert.deepEqual(parsed.tasks, [
    { action: '제출', deadline: '2026-12-10' },
    { action: '확인', deadline: null },
  ]);
  throwsCode(() => parseAnalyzeRequest({ kind: 'reply', summary: '요약', audience: 'boss', format: 'email' }), 'bad_request');
  throwsCode(() => parseAnalyzeRequest({ kind: 'reply', summary: '', audience: 'student', format: 'email' }), 'bad_request');
});

test('질문 답·회신 초안도 작업 기록에 담았다가 그대로 돌려준다', () => {
  const now = 1_800_000_000_000;
  const base: JobRecord = { id: 'x', status: 'done', createdAt: now, updatedAt: now };
  const answer = { found: true, answer: '440이에요', citations: [{ passage_id: 'p1', quote: '440' }], follow_ups: [] };
  assert.deepEqual(toView({ ...base, result: encodeJson(answer), resultType: 'answer' }, now), { status: 'done', answer });
  const draft = { subject: '제목', body: '본문' };
  assert.deepEqual(toView({ ...base, result: encodeJson(draft), resultType: 'draft' }, now), { status: 'done', draft });
});

test('여러 문서 질문: 문서 id가 붙은 구간 id와 문서 제목을 받는다', () => {
  const parsed = parseAnalyzeRequest({
    kind: 'question',
    question: '이런 지침이 있었나?',
    documents: [{ id: 'd1', title: '학자금 안내' }, { id: '../x', title: 'bad' }],
    passages: [{ id: 'd1-p1', text: '본문' }, { id: 'd2-p3', text: '본문2' }],
  });
  assert.equal(parsed.kind, 'question');
  if (parsed.kind !== 'question') return;
  assert.deepEqual(parsed.documents, [{ id: 'd1', title: '학자금 안내' }]);
  throwsCode(
    () => parseAnalyzeRequest({ kind: 'question', question: 'q', passages: [{ id: 'd1-x', text: 'a' }] }),
    'bad_request',
  );
});
