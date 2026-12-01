import { useEffect, useState } from 'react';
import type {
  AnalysisResult,
  Category,
  DeadlineKind,
  Passage,
  SourceKind,
  SummaryTable,
  WarningLevel,
} from '@shared/schemas/result';
import { maskPersonalInfo } from '@shared/pii';
import type { AnalysisInput, QaTurn } from './analysisClient';
import { toIso } from './date';
import { resizeImage } from './resizeImage';

/**
 * 보관함 — 사용자가 고른 문서만, 이 기기 안(IndexedDB)에 보관합니다.
 *
 * 서버로는 아무것도 보내지 않습니다. 그래서 브라우저 데이터를 지우면 보관함도 사라집니다.
 * - 점검 결과(요약·풀이·할 일 등)는 저장 직전에 주민등록번호·전화번호·카드 번호를 가립니다 (shared/pii.ts).
 * - 원본(사진·파일·붙여넣은 글)은 사용자가 고르면 그대로 함께 보관합니다. AI가 뽑은 기한을 나중에
 *   원본과 대조할 수 있어야 믿고 쓸 수 있기 때문입니다 (계획서 결정 5). 원본 속 개인정보는 가릴 수 없어서
 *   저장 전에 알리고, 원본만 따로 지울 수도 있게 합니다. 사용자가 지울 때까지 보관합니다.
 */

/** 보관한 원본 파일 하나. 사진은 AI가 본 것과 같은 크기로 줄여 둡니다 */
export interface SavedOriginalFile {
  name: string;
  type: string;
  blob: Blob;
}

export type SavedOriginal =
  | { kind: 'text'; text: string }
  | { kind: 'files'; files: SavedOriginalFile[] };

export interface SavedTask {
  id: string;
  action: string;
  /** YYYY-MM-DD. 없으면 날짜 미정 */
  deadline: string | null;
  deadline_kind: DeadlineKind;
  if_missed: string;
  evidence: string;
  /** 이 할 일의 근거가 있는 원문 구간. 원본에서 그 부분을 밝게 보여줄 때 씁니다 */
  passageId?: string | null;
}

export interface SavedDocument {
  id: string;
  /** 점검 결과를 저장한 것. ('manual'은 예전 일정 화면에서 직접 적은 항목으로, 읽기만 합니다) */
  source: 'analysis' | 'manual';
  /** 사용자가 고칠 수 있는 이름. 처음엔 문서 종류 */
  title: string;
  docType: string;
  category: Category;
  summary: string;
  /** 핵심 정리. 이 기능이 생기기 전에 저장한 문서에는 없습니다 */
  keyPoints?: string[];
  /** 표로 정리 */
  tables?: SummaryTable[];
  /** 핵심어. AI가 분석할 때 만들고, 사용자가 더하거나 뺄 수 있습니다 */
  keywords: string[];
  /** 넣어 둔 폴더 이름. 없으면 "분류 안 됨" */
  folder?: string | null;
  memo: string;
  /** 처음 보관한 시각 (ISO) */
  savedAt: string;
  /** 마지막으로 열어본 시각 — "며칠 전에 봤던 그 문서" 찾기에 씁니다 */
  viewedAt: string;
  passages: { text: string; easy?: string }[];
  terms: { original: string; easy: string }[];
  warnings: { level: WarningLevel; text: string; source_kind: SourceKind }[];
  tasks: SavedTask[];
  fullText: string;
  /** 이 문서에 대해 주고받은 질문과 답 (개인정보를 가려서). 질문하기 기능 전에 저장한 문서에는 없습니다 */
  questions?: QaTurn[];
  /** 저장할 때 가린 항목 (예: ["전화번호"]) */
  maskedLabels: string[];
  /** 함께 보관한 원본. 보관하지 않았거나 지웠으면 없음 */
  original?: SavedOriginal | null;
  /**
   * 원본과 풀이를 잇는 구간(id, 위치 포함). 원본을 보관했을 때만 둡니다.
   * 원본 글과 글자 그대로 맞춰야 하므로 가리지 않습니다. 원본 자체에 같은 내용이 있어 새로 드러나는 것은 없습니다.
   */
  sourcePassages?: Passage[];
}

// ── 저장소 ──────────────────────────────────────────────

const DB_NAME = 'easy-document';
const STORE = 'documents';
/** 여러 문서(또는 보관함 전체)에 묻는 대화. 고른 문서 묶음마다 하나 */
const CONVERSATIONS = 'conversations';
/** 폴더 이름 목록 같은 보관함 설정 (문서가 하나도 없는 빈 폴더도 남도록) */
const META = 'meta';

let dbPromise: Promise<IDBDatabase | null> | null = null;
/** IndexedDB를 못 쓰는 환경(일부 사생활 보호 모드)에서는 메모리에만 둡니다 */
const memoryStore = new Map<string, SavedDocument>();

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      // 2: 여러 문서에 묻는 대화 저장소, 3: 폴더 목록 저장소. 예전 판에서 올라와도 문서는 그대로 남습니다.
      const request = indexedDB.open(DB_NAME, 3);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(CONVERSATIONS)) db.createObjectStore(CONVERSATIONS, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}


function run<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
  storeName: string = STORE,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        if (!db) {
          reject(new Error('no-db'));
          return;
        }
        const request = work(db.transaction(storeName, mode).objectStore(storeName));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      }),
  );
}

const listeners = new Set<() => void>();
function notify() {
  listeners.forEach((listener) => listener());
}

export async function listDocuments(): Promise<SavedDocument[]> {
  try {
    return await run('readonly', (store) => store.getAll() as IDBRequest<SavedDocument[]>);
  } catch {
    return [...memoryStore.values()];
  }
}

export async function getDocument(id: string): Promise<SavedDocument | undefined> {
  try {
    return await run('readonly', (store) => store.get(id) as IDBRequest<SavedDocument | undefined>);
  } catch {
    return memoryStore.get(id);
  }
}

export async function putDocument(doc: SavedDocument): Promise<void> {
  try {
    await run('readwrite', (store) => store.put(doc));
  } catch {
    memoryStore.set(doc.id, doc);
  }
  notify();
}

export async function deleteDocument(id: string): Promise<void> {
  try {
    await run('readwrite', (store) => store.delete(id));
  } catch {
    memoryStore.delete(id);
  }
  notify();
}

export async function updateDocument(
  id: string,
  change: (doc: SavedDocument) => SavedDocument,
): Promise<SavedDocument | undefined> {
  const doc = await getDocument(id);
  if (!doc) return undefined;
  const next = change(doc);
  await putDocument(next);
  return next;
}

export function markViewed(id: string) {
  return updateDocument(id, (doc) => ({ ...doc, viewedAt: new Date().toISOString() }));
}

/** 보관함 목록을 읽고, 바뀌면 다시 읽는 훅 */
export function useArchive() {
  const [documents, setDocuments] = useState<SavedDocument[] | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      void listDocuments().then((docs) => {
        if (alive) setDocuments(docs);
      });
    load();
    listeners.add(load);
    return () => {
      alive = false;
      listeners.delete(load);
    };
  }, []);

  return documents;
}

// ── 만들기 ──────────────────────────────────────────────

function newId(): string {
  return crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * 점검 결과를 보관용 모양으로 바꿉니다. 모든 글을 개인정보 가리기에 통과시킵니다.
 */
/**
 * 분석에 쓴 입력을 보관용 원본으로 바꿉니다.
 * 사진은 AI가 본 것과 같은 크기(긴 변 2000px JPEG)로 줄입니다. 글씨는 충분히 읽히고 용량은 크게 줄어듭니다.
 */
export async function originalFromInput(input: AnalysisInput): Promise<SavedOriginal> {
  if (input.kind === 'text') return { kind: 'text', text: input.text };
  const files = await Promise.all(
    input.files.map(async (file): Promise<SavedOriginalFile> => {
      if (!file.type.startsWith('image/')) return { name: file.name, type: file.type, blob: file };
      try {
        const blob = await resizeImage(file);
        return { name: file.name, type: blob.type || 'image/jpeg', blob };
      } catch {
        return { name: file.name, type: file.type, blob: file };
      }
    }),
  );
  return { kind: 'files', files };
}

/**
 * 보관한 문서의 원문 구간을 질문용으로 (가린 글, id는 순서대로 p1, p2 …).
 * 원본을 보관했으면 원본 위치와 이어진 구간(sourcePassages)이 같은 순서라서 sourcePassageId로 바꿀 수 있습니다.
 */
export function askPassagesOf(doc: SavedDocument): { id: string; text: string; order: number }[] {
  return doc.passages.map((passage, index) => ({ id: `p${index + 1}`, text: passage.text, order: index + 1 }));
}

/** 질문용 구간 id(p3) → 원본 칸이 쓰는 구간 id. 원본을 보관하지 않았으면 null */
export function sourcePassageId(doc: SavedDocument, askId: string): string | null {
  const index = Number(askId.replace(/^.*p/, '')) - 1;
  const ordered = [...(doc.sourcePassages ?? [])].sort((a, b) => a.order - b.order);
  return ordered[index]?.id ?? null;
}

// ── 폴더와 키워드 ────────────────────────────────────────

const memoryFolders: string[] = [];
const FOLDER_NAME_MAX = 30;

async function storedFolders(): Promise<string[]> {
  try {
    const record = await run('readonly', (store) => store.get('folders') as IDBRequest<{ names: string[] } | undefined>, META);
    return record?.names ?? [];
  } catch {
    return [...memoryFolders];
  }
}

async function saveFolders(names: string[]): Promise<void> {
  try {
    await run('readwrite', (store) => store.put({ id: 'folders', names }), META);
  } catch {
    memoryFolders.splice(0, memoryFolders.length, ...names);
  }
  notify();
}

/** 폴더 이름 다듬기: 앞뒤 공백 제거, 길이 제한, 개인정보 가림 */
export function cleanFolderName(name: string): string {
  return maskPersonalInfo(name.replace(/\s+/g, ' ').trim()).text.slice(0, FOLDER_NAME_MAX);
}

export async function createFolder(name: string): Promise<string | null> {
  const clean = cleanFolderName(name);
  if (!clean) return null;
  const names = await storedFolders();
  if (!names.includes(clean)) await saveFolders([...names, clean]);
  return clean;
}

/** 폴더를 지웁니다. 안에 있던 문서는 지우지 않고 "분류 안 됨"으로 돌아갑니다 */
export async function deleteFolder(name: string): Promise<void> {
  const docs = await listDocuments();
  for (const doc of docs.filter((item) => item.folder === name)) {
    await putDocument({ ...doc, folder: null });
  }
  await saveFolders((await storedFolders()).filter((item) => item !== name));
}

/** 문서를 폴더로 옮깁니다 (null이면 "분류 안 됨") */
export function moveToFolder(docId: string, folder: string | null) {
  return updateDocument(docId, (doc) => ({ ...doc, folder }));
}

/** 문서의 키워드를 바꿉니다. 겹치는 것과 빈 것을 빼고, 개인정보는 가립니다 */
export function setKeywords(docId: string, keywords: string[]) {
  const clean = [
    ...new Set(keywords.map((keyword) => maskPersonalInfo(keyword.replace(/^#/, '').trim()).text).filter(Boolean)),
  ].filter((keyword) => !keyword.includes('*'));
  return updateDocument(docId, (doc) => ({ ...doc, keywords: clean.slice(0, 20) }));
}

/** 폴더 목록: 만들어 둔 폴더 + 문서에 붙어 있는 폴더(백업에서 불러온 것 등), 가나다순 */
export function useFolders(documents: SavedDocument[] | null): string[] {
  const [stored, setStored] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    const load = () => void storedFolders().then((names) => alive && setStored(names));
    load();
    listeners.add(load);
    return () => {
      alive = false;
      listeners.delete(load);
    };
  }, []);
  const fromDocs = (documents ?? []).map((doc) => doc.folder).filter((name): name is string => Boolean(name));
  return [...new Set([...stored, ...fromDocs])].sort((a, b) => a.localeCompare(b, 'ko'));
}

/** 정렬 방식 */
export type SortKey = 'viewed' | 'saved' | 'name' | 'deadline';

/** 가장 가까운(오늘 이후) 기한. 없으면 null */
export function nextDeadline(doc: SavedDocument): string | null {
  const today = toIso(new Date());
  return (
    doc.tasks
      .map((task) => task.deadline)
      .filter((date): date is string => Boolean(date) && date! >= today)
      .sort()[0] ?? null
  );
}

export function sortDocuments(docs: SavedDocument[], key: SortKey): SavedDocument[] {
  const list = [...docs];
  if (key === 'viewed') return list.sort((a, b) => b.viewedAt.localeCompare(a.viewedAt));
  if (key === 'saved') return list.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  if (key === 'name') return list.sort((a, b) => a.title.localeCompare(b.title, 'ko'));
  // 기한 가까운 순: 기한이 없는 문서는 뒤로
  return list.sort((a, b) => {
    const da = nextDeadline(a);
    const db = nextDeadline(b);
    if (da && db) return da.localeCompare(db);
    if (da) return -1;
    if (db) return 1;
    return b.viewedAt.localeCompare(a.viewedAt);
  });
}

/** 키워드별 문서 수 (많은 순) */
export function keywordCounts(docs: SavedDocument[]): { keyword: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const doc of docs) for (const keyword of doc.keywords) counts.set(keyword, (counts.get(keyword) ?? 0) + 1);
  return [...counts.entries()]
    .map(([keyword, count]) => ({ keyword, count }))
    .sort((a, b) => b.count - a.count || a.keyword.localeCompare(b.keyword, 'ko'));
}

// ── 여러 문서에 묻는 대화 ────────────────────────────────

export interface Conversation {
  /** 고른 문서 묶음 (conversationKey) */
  id: string;
  docIds: string[];
  turns: QaTurn[];
  updatedAt: string;
}

const memoryConversations = new Map<string, Conversation>();

/** 같은 문서들을 고르면 같은 대화가 이어지도록 묶음을 이름 짓습니다. 아무것도 고르지 않으면 보관함 전체 */
export function conversationKey(docIds: string[]): string {
  return docIds.length === 0 ? 'all' : `docs:${[...docIds].sort().join(',')}`;
}

export async function getConversation(id: string): Promise<Conversation | undefined> {
  try {
    return await run('readonly', (store) => store.get(id) as IDBRequest<Conversation | undefined>, CONVERSATIONS);
  } catch {
    return memoryConversations.get(id);
  }
}

/** 대화에 질문 하나를 더합니다 (개인정보는 가려서) */
export async function addConversationTurn(docIds: string[], turn: QaTurn): Promise<void> {
  const id = conversationKey(docIds);
  const current = await getConversation(id);
  const next: Conversation = {
    id,
    docIds,
    turns: [...(current?.turns ?? []), maskTurn(turn, (text) => maskPersonalInfo(text).text)],
    updatedAt: new Date().toISOString(),
  };
  try {
    await run('readwrite', (store) => store.put(next), CONVERSATIONS);
  } catch {
    memoryConversations.set(id, next);
  }
  notify();
}

/** 고른 문서 묶음의 대화를 읽고, 바뀌면 다시 읽는 훅 */
export function useConversation(id: string): Conversation | null {
  // 고른 문서를 바꾼 직후 이전 묶음의 대화가 잠깐 보이지 않도록, 읽어 온 묶음 id와 함께 둡니다.
  const [loaded, setLoaded] = useState<{ id: string; value: Conversation | null } | null>(null);
  const conversation = loaded?.id === id ? loaded.value : null;
  useEffect(() => {
    let alive = true;
    const load = () => void getConversation(id).then((value) => alive && setLoaded({ id, value: value ?? null }));
    load();
    listeners.add(load);
    return () => {
      alive = false;
      listeners.delete(load);
    };
  }, [id]);
  return conversation;
}

/** 질문 내역에도 문서 속 개인정보가 옮겨 적힐 수 있어 다른 글 결과처럼 가립니다 */
function maskTurn(turn: QaTurn, mask: (text: string) => string): QaTurn {
  return {
    question: mask(turn.question),
    askedAt: turn.askedAt,
    answer: {
      ...turn.answer,
      answer: mask(turn.answer.answer),
      citations: turn.answer.citations.map((citation) => ({ ...citation, quote: mask(citation.quote) })),
      follow_ups: turn.answer.follow_ups.map(mask),
    },
  };
}

/** 보관한 문서에 질문 하나를 더합니다 */
export function addQuestion(docId: string, turn: QaTurn) {
  const masked = new Set<string>();
  const mask = (text: string) => {
    const outcome = maskPersonalInfo(text);
    outcome.masked.forEach((label) => masked.add(label));
    return outcome.text;
  };
  const next = maskTurn(turn, mask);
  return updateDocument(docId, (doc) => ({
    ...doc,
    questions: [...(doc.questions ?? []), next],
    maskedLabels: [...new Set([...doc.maskedLabels, ...masked])],
  }));
}

/** 원본만 지웁니다. 풀이는 남습니다 */
export function removeOriginal(id: string) {
  return updateDocument(id, (doc) => ({ ...doc, original: null, sourcePassages: undefined }));
}

export function documentFromResult(
  result: AnalysisResult,
  options: { title: string; memo: string; original?: SavedOriginal | null; questions?: QaTurn[] },
): SavedDocument {
  const masked = new Set<string>();
  const mask = (text: string) => {
    const outcome = maskPersonalInfo(text);
    outcome.masked.forEach((label) => masked.add(label));
    return outcome.text;
  };
  const now = new Date().toISOString();

  const doc: SavedDocument = {
    id: newId(),
    source: 'analysis',
    title: mask(options.title.trim() || result.doc_type),
    docType: mask(result.doc_type),
    category: result.category,
    summary: mask(result.summary),
    keyPoints: (result.key_points ?? []).map((point) => mask(point.text)),
    tables: (result.tables ?? []).map((table) => ({
      ...table,
      title: mask(table.title),
      columns: table.columns.map(mask),
      rows: table.rows.map((row) => row.map(mask)),
      note: mask(table.note),
    })),
    // 가린 흔적(*)이 남은 핵심어는 검색에 쓸모가 없으니 아예 저장하지 않습니다.
    keywords: result.keywords.map(mask).filter((keyword) => keyword && !keyword.includes('*')),
    memo: mask(options.memo),
    savedAt: now,
    viewedAt: now,
    passages: [...result.passages]
      .sort((a, b) => a.order - b.order)
      .map((passage) => ({ text: mask(passage.text), easy: passage.easy && mask(passage.easy) })),
    terms: result.terms.map((term) => ({ original: mask(term.original), easy: mask(term.easy) })),
    warnings: result.warnings.map((warning) => ({
      level: warning.level,
      text: mask(warning.text),
      source_kind: warning.source_kind,
    })),
    tasks: result.tasks.map((task) => ({
      id: newId(),
      action: mask(task.action),
      deadline: task.deadline,
      deadline_kind: task.deadline_kind,
      if_missed: mask(task.if_missed),
      evidence: mask(task.evidence),
      passageId: task.passage_id,
    })),
    fullText: mask(result.full_text || result.passages.map((passage) => passage.text).join('\n\n')),
    questions: (options.questions ?? []).map((turn) => maskTurn(turn, mask)),
    maskedLabels: [],
    original: options.original ?? null,
    sourcePassages: options.original ? result.passages : undefined,
  };
  doc.maskedLabels = [...masked];
  return doc;
}

// ── 찾기 ────────────────────────────────────────────────


/**
 * 보관함 검색. 띄어쓰기로 나눈 낱말이 모두 들어 있는 문서만 남기고,
 * 제목·핵심어에 걸리면 본문에 걸린 것보다 위로 올립니다.
 * 검색어가 없으면 최근에 본 순서대로 돌려줍니다.
 */
export function searchDocuments(docs: SavedDocument[], query: string): SavedDocument[] {
  const pool = docs;

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const byViewed = (a: SavedDocument, b: SavedDocument) => b.viewedAt.localeCompare(a.viewedAt);
  if (words.length === 0) return [...pool].sort(byViewed);

  const scored = pool
    .map((doc) => {
      const head = [doc.title, doc.docType, ...doc.keywords].join(' ').toLowerCase();
      const body = [
        doc.summary,
        ...(doc.keyPoints ?? []),
        doc.memo,
        doc.fullText,
        ...doc.tasks.map((task) => task.action),
        ...doc.terms.map((term) => `${term.original} ${term.easy}`),
        ...(doc.questions ?? []).map((turn) => `${turn.question} ${turn.answer.answer}`),
      ]
        .join(' ')
        .toLowerCase();
      let score = 0;
      for (const word of words) {
        if (head.includes(word)) score += 3;
        else if (body.includes(word)) score += 1;
        else return null;
      }
      return { doc, score };
    })
    .filter((entry): entry is { doc: SavedDocument; score: number } => entry !== null);

  return scored
    .sort((a, b) => b.score - a.score || byViewed(a.doc, b.doc))
    .map((entry) => entry.doc);
}

/** 검색어 주변 한 토막을 보여주기 위한 발췌 */
export function excerpt(doc: SavedDocument, query: string, radius = 40): string | null {
  const word = query.trim().split(/\s+/)[0];
  if (!word) return null;
  const haystack = `${doc.memo}\n${doc.fullText}`;
  const index = haystack.toLowerCase().indexOf(word.toLowerCase());
  if (index < 0) return null;
  const start = Math.max(0, index - radius);
  const end = Math.min(haystack.length, index + word.length + radius);
  return `${start > 0 ? '…' : ''}${haystack.slice(start, end).replace(/\s+/g, ' ')}${end < haystack.length ? '…' : ''}`;
}

// ── 백업 ────────────────────────────────────────────────

/** 백업 파일 안의 원본 파일. 파일 내용은 글자(data URL)로 바꿔 담습니다 */
interface BackupFile {
  name: string;
  type: string;
  dataUrl: string;
}
type BackupOriginal = { kind: 'text'; text: string } | { kind: 'files'; files: BackupFile[] };
type BackupDocument = Omit<SavedDocument, 'original'> & { original?: BackupOriginal | null };

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * 기기를 바꾸거나 브라우저를 지우기 전에 보관함을 파일로 받아둡니다.
 * 원본 파일도 함께 담기므로, 원본을 보관한 문서가 많으면 파일이 커지고 개인정보가 들어 있을 수 있습니다.
 */
export async function exportBackup(): Promise<Blob> {
  const docs = await listDocuments();
  const documents: BackupDocument[] = await Promise.all(
    docs.map(async (doc) => {
      const original = doc.original;
      if (!original || original.kind === 'text') return { ...doc, original };
      const files = await Promise.all(
        original.files.map(async (file) => ({
          name: file.name,
          type: file.type,
          dataUrl: await blobToDataUrl(file.blob),
        })),
      );
      return { ...doc, original: { kind: 'files' as const, files } };
    }),
  );
  return new Blob([JSON.stringify({ app: 'easy-document', version: 2, documents }, null, 2)], {
    type: 'application/json',
  });
}

export async function importBackup(file: File): Promise<number> {
  const data = JSON.parse(await file.text()) as { app?: string; documents?: BackupDocument[] };
  if (data.app !== 'easy-document' || !Array.isArray(data.documents)) {
    throw new Error('not-a-backup');
  }
  let count = 0;
  for (const doc of data.documents) {
    if (typeof doc?.id !== 'string' || !Array.isArray(doc.tasks)) continue;
    // 다른 곳에서 만든 파일일 수 있으니 불러올 때도 글 결과는 한 번 더 가립니다
    const mask = (text: string) => maskPersonalInfo(text ?? '').text;
    let original: SavedOriginal | null = null;
    if (doc.original?.kind === 'text' && typeof doc.original.text === 'string') {
      original = { kind: 'text', text: doc.original.text };
    } else if (doc.original?.kind === 'files' && Array.isArray(doc.original.files)) {
      const files = await Promise.all(
        doc.original.files
          // 데이터 URL만 받습니다. 다른 주소를 불러오게 만드는 파일은 건너뜁니다.
          .filter((item) => typeof item.dataUrl === 'string' && item.dataUrl.startsWith('data:'))
          .map(async (item) => ({
            name: String(item.name),
            type: String(item.type),
            blob: await (await fetch(item.dataUrl)).blob(),
          })),
      );
      original = files.length > 0 ? { kind: 'files', files } : null;
    }
    await putDocument({
      ...doc,
      fullText: mask(doc.fullText),
      memo: mask(doc.memo),
      keyPoints: Array.isArray(doc.keyPoints) ? doc.keyPoints.map((point) => mask(String(point))) : undefined,
      tables: Array.isArray(doc.tables) ? doc.tables : undefined,
      // 다른 곳에서 만든 파일일 수 있으니 모양이 맞는 질문만 가려서 받습니다.
      questions: Array.isArray(doc.questions)
        ? doc.questions
            .filter(
              (turn) =>
                typeof turn?.question === 'string' &&
                typeof turn.answer?.answer === 'string' &&
                Array.isArray(turn.answer.citations) &&
                Array.isArray(turn.answer.follow_ups),
            )
            .map((turn) => maskTurn(turn, mask))
        : undefined,
      original,
      sourcePassages: original ? doc.sourcePassages : undefined,
    });
    count += 1;
  }
  return count;
}
