import type { SQSEvent } from 'aws-lambda';
import { analyzeDocument, type AnalyzeRequest, type ModelConfig } from '../core/analyze';
import { AnalysisError } from '../core/errors';
import { claimJob, finishJob } from '../core/jobs';
import type { QueuedRequest } from '../core/requests';
import { takeImages } from '../core/uploads';
import { env } from '../http';

/**
 * 분석 작업자 — 대기열(SQS)에서 작업을 하나씩 꺼내 Bedrock(Claude)으로 분석합니다.
 *
 * - 동시에 처리하는 개수는 대기열 설정(MaximumConcurrency)으로 묶여 있어 비용 상한이 생깁니다.
 * - 실패해도 다시 시도하지 않습니다. 같은 문서를 두 번 분석해 두 번 과금되는 일을 막고,
 *   실패 사유는 작업 기록에 적어 화면에 보여줍니다.
 */
const modelConfig: ModelConfig = {
  model: process.env.MODEL_ID ?? 'anthropic.claude-opus-5',
  fallbackModel: process.env.FALLBACK_MODEL_ID || null,
  region: process.env.BEDROCK_REGION || process.env.AWS_REGION,
};

async function toAnalyzeRequest(request: QueuedRequest): Promise<AnalyzeRequest> {
  const hint = request.docTypeHint ? { docTypeHint: request.docTypeHint } : {};
  if (request.kind === 'text') return { kind: 'text', text: request.text, ...hint };
  // 사진은 읽은 직후 S3에서 지웁니다(성공·실패 모두).
  const images = await takeImages(env('UPLOAD_BUCKET'), request.uploadId, request.count);
  return { kind: 'images', images, ...hint };
}

export async function handler(event: SQSEvent): Promise<void> {
  const table = env('TABLE_NAME');

  for (const record of event.Records) {
    const { jobId, request } = JSON.parse(record.body) as { jobId: string; request: QueuedRequest };

    if (!(await claimJob(table, jobId, Date.now()))) {
      console.warn('job already claimed, skipping', { jobId });
      continue;
    }

    const startedAt = Date.now();
    try {
      const result = await analyzeDocument(await toAnalyzeRequest(request), modelConfig);
      await finishJob(table, jobId, Date.now(), { result });
      console.info('job done', { jobId, kind: request.kind, ms: Date.now() - startedAt });
    } catch (error) {
      const failure =
        error instanceof AnalysisError
          ? { code: error.code, message: error.message }
          : { code: 'upstream' as const, message: '점검 중 문제가 생겼어요. 잠시 뒤에 다시 시도해 주세요.' };
      if (!(error instanceof AnalysisError)) {
        console.error('job crashed', { jobId, error: error instanceof Error ? error.message : String(error) });
      }
      await finishJob(table, jobId, Date.now(), { error: failure });
    }
  }
}
