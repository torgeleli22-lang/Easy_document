import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AnalysisResult } from '../../shared/schemas/result';
import { AnalysisError } from '../src/core/errors';
import { rowsOf, toParameters } from '../src/core/db';
import { STALE_AFTER_MS, toView, withFullText, withoutFullText, type JobRecord } from '../src/core/jobs';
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

test('결과는 전체 글을 빼고 저장하고, 꺼낼 때 구간 순서대로 다시 만든다', () => {
  const stored = withoutFullText(result);
  assert.equal('full_text' in stored, false);
  assert.deepEqual(withFullText(JSON.parse(JSON.stringify(stored))), result);
});

test('작업 상태: 끝난 작업은 결과를, 너무 오래 멈춘 작업은 시간 초과 실패를 보여준다', () => {
  const base: JobRecord = { status: 'running', ageMs: 1000, result: null, error: null };
  assert.deepEqual(toView(base), { status: 'running' });
  assert.equal(toView({ ...base, ageMs: STALE_AFTER_MS + 1 }).error?.code, 'timeout');
  assert.deepEqual(toView({ ...base, status: 'done', result }).result, result);
  const failed = toView({ ...base, status: 'failed', error: { code: 'refused', message: '안 돼요' } });
  assert.deepEqual(failed, { status: 'failed', error: { code: 'refused', message: '안 돼요' } });
  // 끝난 작업은 오래돼도 결과를 그대로 보여준다
  assert.equal(toView({ ...base, status: 'done', result, ageMs: STALE_AFTER_MS * 2 }).status, 'done');
});

test('DB 매개변수: 값은 SQL에 이어 붙이지 않고 형식에 맞는 매개변수로 보낸다', () => {
  assert.deepEqual(
    toParameters({
      id: { uuid: '0b6f1c1e-5d2a-4c3b-9a7e-1f2e3d4c5b6a' },
      status: 'done',
      limit: 100,
      ratio: 0.5,
      flag: true,
      error: null,
      result: { json: { a: 1 } },
    }),
    [
      { name: 'id', value: { stringValue: '0b6f1c1e-5d2a-4c3b-9a7e-1f2e3d4c5b6a' }, typeHint: 'UUID' },
      { name: 'status', value: { stringValue: 'done' } },
      { name: 'limit', value: { longValue: 100 } },
      { name: 'ratio', value: { doubleValue: 0.5 } },
      { name: 'flag', value: { booleanValue: true } },
      { name: 'error', value: { isNull: true } },
      { name: 'result', value: { stringValue: '{"a":1}' }, typeHint: 'JSON' },
    ],
  );
});

test('DB 결과: 열 이름을 붙여 행으로 바꾼다', () => {
  const rows = rowsOf({
    columnMetadata: [{ name: 'status' }, { name: 'age_ms' }, { name: 'error' }],
    records: [[{ stringValue: 'running' }, { longValue: 1200 }, { isNull: true }]],
  });
  assert.deepEqual(rows, [{ status: 'running', age_ms: 1200, error: null }]);
  assert.deepEqual(rowsOf({}), []);
});
