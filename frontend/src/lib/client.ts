import type { AnalysisClient, FollowUpClient } from './analysisClient';
import { createHttpAnalysisClient, createHttpFollowUpClient } from './httpClient';
import { createMockAnalysisClient, createMockFollowUpClient } from './mockClient';

/**
 * 화면이 쓸 분석 클라이언트를 고르는 단 한 곳.
 *
 * VITE_API_URL(서버 주소)이 있으면 실제 서버에, 없으면 목업에 연결합니다.
 * 주소가 있어도 VITE_USE_MOCK=true면 목업을 씁니다.
 * 화면 코드는 어느 쪽인지 알 필요가 없습니다.
 */
const apiUrl = import.meta.env.VITE_API_URL?.trim();

/** 목업으로 동작하는지. 첫 화면의 "예시 문서로 해보기"를 이때만 보여줍니다 */
export const isMockMode = !apiUrl || import.meta.env.VITE_USE_MOCK === 'true';

export function createAnalysisClient(): AnalysisClient {
  return isMockMode ? createMockAnalysisClient() : createHttpAnalysisClient(apiUrl!);
}

/** 문서에 질문하기·회신 초안용 클라이언트 */
export function createFollowUpClient(): FollowUpClient {
  return isMockMode ? createMockFollowUpClient() : createHttpFollowUpClient(apiUrl!);
}
