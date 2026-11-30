import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AnalysisResult } from '../../shared/schemas/result';
import { AnalysisError } from '../src/core/errors';
import { STALE_AFTER_MS, decodeResult, encodeResult, seoulDate, toView, type JobRecord } from '../src/core/jobs';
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
