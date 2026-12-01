import { analyzeDocument, type AnalyzeRequest, type ModelConfig } from '../core/analyze';
import { answerQuestion, draftReply } from '../core/ask';
import { AnalysisError } from '../core/errors';
import { BEDROCK_REGION, MODEL_ID } from '../core/bedrock';
import { claimJob, finishJob, type JobOutcome } from '../core/jobs';
import type { JobRequest, QuestionRequest, ReplyRequest } from '../core/requests';
import { takeImages } from '../core/uploads';
import { env } from '../http';

/**
 * 분석 작업자 — 접수 Lambda가 비동기로 부르면 작업 하나를 Bedrock(Claude)으로 처리합니다.
 * 문서 분석, 문서에 질문하기, 회신 초안 세 가지를 같은 작업 기록·조회 흐름으로 처리합니다.
 *
 * - 실패해도 다시 시도하지 않습니다(비동기 호출 설정에서 재시도 0회). 같은 문서를 두 번 분석해
 *   두 번 과금되는 일을 막고, 실패 사유는 작업 기록에 적어 화면에 보여줍니다.
 * - 혹시 같은 호출이 두 번 와도 "대기 → 진행" 조건부 전환 때문에 분석은 한 번만 합니다.
 */
const modelConfig: ModelConfig = {
  model: MODEL_ID,
  fallbackModel: null,
  region: BEDROCK_REGION,
};

type AnalysisJobRequest = Exclude<JobRequest, QuestionRequest | ReplyRequest>;

async function toAnalyzeRequest(request: AnalysisJobRequest): Promise<AnalyzeRequest> {
  const hint = request.docTypeHint ? { docTypeHint: request.docTypeHint } : {};
  if (request.kind === 'text') return { kind: 'text', text: request.text, ...hint };
  if (request.kind === 'pdf') {
    const images = await takeImages(env('UPLOAD_BUCKET'), request.uploadId, request.count);
    return { kind: 'pdf', text: request.text, images, pages: request.pages, ...hint };
  }
  // 사진은 읽은 직후 S3에서 지웁니다(성공·실패 모두).
  const images = await takeImages(env('UPLOAD_BUCKET'), request.uploadId, request.count);
  return { kind: 'images', images, ...hint };
}

export async function handler(event: { jobId: string; request: JobRequest }): Promise<void> {
  const table = env('TABLE_NAME');
  const { jobId, request } = event;

  if (!(await claimJob(table, jobId, Date.now()))) {
    console.warn('job already claimed, skipping', { jobId });
    return;
  }

  const startedAt = Date.now();
  try {
    const outcome: JobOutcome =
      request.kind === 'question'
        ? { answer: await answerQuestion(request, modelConfig) }
        : request.kind === 'reply'
          ? { draft: await draftReply(request, modelConfig) }
          : { result: await analyzeDocument(await toAnalyzeRequest(request), modelConfig) };
    await finishJob(table, jobId, Date.now(), outcome);
    console.info('job done', { jobId, kind: request.kind, ms: Date.now() - startedAt });
  } catch (error) {
    const failure =
      error instanceof AnalysisError
        ? { code: error.code, message: error.message }
        : { code: 'upstream' as const, message: '점검 중 문제가 생겼어요. 잠시 뒤에 다시 시도해 주세요.' };
    if (!(error instanceof AnalysisError)) {
      console.error('job crashed', {
        jobId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    await finishJob(table, jobId, Date.now(), { error: failure });
  }
}
