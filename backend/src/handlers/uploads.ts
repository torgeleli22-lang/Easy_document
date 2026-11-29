import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { AnalysisError } from '../core/errors';
import { MAX_IMAGES, createUploadSlots, isAllowedType } from '../core/uploads';
import { env, handle, parseBody } from '../http';

/**
 * POST /uploads — 사진 N장을 S3에 직접 올릴 임시 주소(5분)를 발급합니다.
 * 크기와 형식은 S3가 직접 검사합니다(core/uploads.ts).
 */
export async function handler(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  return handle(event, async () => {
    const { contentTypes } = parseBody(event);
    if (
      !Array.isArray(contentTypes) ||
      contentTypes.length < 1 ||
      contentTypes.length > MAX_IMAGES ||
      !contentTypes.every(isAllowedType)
    ) {
      throw new AnalysisError('bad_request', `사진은 JPG·PNG·WEBP로 ${MAX_IMAGES}장까지 올릴 수 있어요.`);
    }
    return { status: 200, body: await createUploadSlots(env('UPLOAD_BUCKET'), contentTypes) };
  });
}
