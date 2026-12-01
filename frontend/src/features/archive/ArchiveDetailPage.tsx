import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  addQuestion,
  askPassagesOf,
  deleteDocument,
  getDocument,
  createFolder,
  markViewed,
  moveToFolder,
  setKeywords,
  sourcePassageId,
  updateDocument,
  useArchive,
  useFolders,
  type SavedDocument,
} from '@/lib/archive';
import { maskText } from '@shared/pii';
import { daysUntil, formatAgo, formatDate, formatDday, toIso } from '@/lib/date';
import { AskPanel } from '@/features/result/AskPanel';
import { KeyPointsCard } from '@/features/result/cards/KeyPointsCard';
import { SummaryTablesCard } from '@/features/result/cards/SummaryTablesCard';
import { ReplyPanel } from '@/features/result/ReplyPanel';
import { CATEGORY_TONE } from './ArchivePage';
import { OriginalSection } from './OriginalSection';
import './archive.css';

const LEVEL_LABEL = { high: '꼭 확인', medium: '확인 권장', low: '참고' } as const;
const LEVEL_TONE = { high: 'danger', medium: 'warning', low: 'neutral' } as const;

type Tab = 'explain' | 'original' | 'ask' | 'reply';

/**
 * 보관한 문서 하나 (업무 화면 오른쪽).
 *
 * 머리말(종류·저장일·제목), 가까운 할 일 막대, 탭(해설 / 원문 / 질문하기 / 전달 글)으로 나눠 보여줍니다.
 * 열 때마다 "마지막으로 본 날"을 갱신해서, 보관함에서 "며칠 전에 본 것"으로 찾을 수 있게 합니다.
 */
export function ArchiveDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const documents = useArchive();
  const folders = useFolders(documents);
  const [missing, setMissing] = useState(false);
  const [editing, setEditing] = useState(false);
  // 할 일의 "원본에서 보기"를 누르면 그 부분을 원본에서 밝게 보여줍니다
  const [activePassage, setActivePassage] = useState<string | null>(null);
  const originalRef = useRef<HTMLElement>(null);

  const [tab, setTab] = useState<Tab>('explain');

  // 문서를 바꾸면 해설 탭부터 봅니다
  useEffect(() => {
    setTab('explain');
    setEditing(false);
    setActivePassage(null);
  }, [id]);

  // "원본에서 보기": 원문 탭으로 옮긴 뒤 그 부분을 원본에서 밝게 보여줍니다
  const showInOriginal = useCallback((passageId: string) => {
    setActivePassage(passageId);
    setTab('original');
    requestAnimationFrame(() => {
      const section = originalRef.current;
      if (!section) return;
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      section.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
      section.focus({ preventScroll: true });
    });
  }, []);

  // 처음 열 때 한 번 "봤다"고 표시합니다
  useEffect(() => {
    void getDocument(id).then((found) => {
      if (!found) setMissing(true);
      else void markViewed(id);
    });
  }, [id]);

  const doc = documents?.find((item) => item.id === id);

  // 보관함의 "여러 문서에 질문하기"에서 근거의 "원본에서 보기"로 들어오면(?p=p5) 원본에서 그 부분을 보여줍니다.
  const [searchParams] = useSearchParams();
  const deepLinked = useRef(false);
  useEffect(() => {
    const askId = searchParams.get('p');
    if (deepLinked.current || !askId || !doc?.original) return;
    const target = sourcePassageId(doc, askId);
    if (!target) return;
    deepLinked.current = true;
    requestAnimationFrame(() => showInOriginal(target));
  }, [doc, searchParams, showInOriginal]);

  if (missing) {
    return (
      <div className="pane">
        <section className="panel">
          <h2 className="panel__title">문서를 찾을 수 없어요</h2>
          <p>지워졌거나 다른 기기에 저장된 문서예요.</p>
          <div>
            <Link to="/archive" className="button button--primary">
              보관함으로
            </Link>
          </div>
        </section>
      </div>
    );
  }
  if (!doc) return <div className="pane" aria-busy="true" />;

  const handleDelete = async () => {
    if (!window.confirm(`"${doc.title}"을(를) 보관함에서 지울까요? 되돌릴 수 없어요.`)) return;
    await deleteDocument(doc.id);
    navigate('/archive', { replace: true });
  };

  const { tone, label: toneLabel } = CATEGORY_TONE[doc.category] ?? CATEGORY_TONE.unknown;
  // 오늘 이후 가장 가까운 기한의 할 일 (PDF의 "지금 할 일" 막대)
  const nextTask = doc.tasks
    .filter((task) => task.deadline && daysUntil(task.deadline) >= 0)
    .sort((a, b) => a.deadline!.localeCompare(b.deadline!))[0];
  const questionCount = doc.questions?.length ?? 0;
  const tabs: { key: Tab; label: string }[] = [
    { key: 'explain', label: '해설' },
    { key: 'original', label: '원문' },
    { key: 'ask', label: questionCount ? `질문하기 ${questionCount}` : '질문하기' },
    { key: 'reply', label: '전달 글' },
  ];

  return (
    <div className="pane">
      <p className="pane__back">
        <Link to="/archive">‹ 목록</Link>
      </p>

      <header className="pane__head">
        <p className="pane__meta">
          <span className={`dot dot--${tone}`} aria-hidden="true" />
          {toneLabel} · {doc.docType !== doc.title ? `${doc.docType} · ` : ''}
          저장 {formatDate(toIso(new Date(doc.savedAt)))} · 마지막으로 본 날 {formatAgo(doc.viewedAt)}
          {doc.maskedLabels.length > 0 && ` · ${doc.maskedLabels.join(', ')} 가림`}
        </p>
        <div className="pane__titlerow">
          <h2 className="pane__title">{doc.title}</h2>
          <div className="pane__actions">
            <button type="button" className="button button--secondary button--small" onClick={() => setEditing(true)}>
              이름·메모 고치기
            </button>
            <button type="button" className="button button--quiet" onClick={handleDelete}>
              지우기
            </button>
          </div>
        </div>
        <Organizer doc={doc} folders={folders} />
      </header>

      {nextTask && (
        <div className="nowbar">
          <p>
            <strong>가까운 할 일</strong> · {nextTask.action} ({formatDate(nextTask.deadline!)}까지)
          </p>
          <span className="tag tag--warning">{formatDday(nextTask.deadline!)}</span>
          {doc.original && nextTask.passageId && (
            <button type="button" className="button button--primary button--small" onClick={() => showInOriginal(nextTask.passageId!)}>
              원본에서 보기
            </button>
          )}
        </div>
      )}

      {editing && <EditForm doc={doc} onDone={() => setEditing(false)} />}

      <div className="tabs" role="tablist" aria-label="문서 보기">
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            id={`tab-${item.key}`}
            aria-selected={tab === item.key}
            aria-controls={`panel-${item.key}`}
            className="tabs__tab"
            onClick={() => setTab(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'explain' && (
        <div className="tabpanel" role="tabpanel" id="panel-explain" aria-labelledby="tab-explain">
          <section className="panel">
            <h3 className="panel__title">해설</h3>
            {doc.summary && <p className="archive-detail__summary">{doc.summary}</p>}
            {doc.keyPoints && doc.keyPoints.length > 0 && (
              <KeyPointsCard points={doc.keyPoints.map((text) => ({ text, passage_id: null }))} />
            )}
            {doc.memo && <p className="meta">메모: {doc.memo}</p>}
          </section>

          {doc.tables && doc.tables.length > 0 && (
            <section className="panel">
              <h3 className="panel__title">표로 정리</h3>
              <SummaryTablesCard tables={doc.tables.map((table) => ({ ...table, passage_id: null }))} />
            </section>
          )}

          <div className="panel-grid">
            {doc.tasks.length > 0 && (
              <section className="panel">
                <h3 className="panel__title">해야 할 일</h3>
                <ul className="deadline-list">
                  {doc.tasks.map((task) => (
                    <li key={task.id} className="deadline">
                      <div className="deadline__body">
                        <p className="deadline__action">{task.action}</p>
                        <p className="deadline__meta">
                          {task.deadline ? `${formatDate(task.deadline)}까지` : '날짜 확인 필요'}
                        </p>
                        {task.if_missed && <p className="deadline__meta">{task.if_missed}</p>}
                        {doc.original && task.passageId && (
                          <button
                            type="button"
                            className="button button--quiet deadline__source"
                            onClick={() => showInOriginal(task.passageId!)}
                          >
                            원본에서 보기
                          </button>
                        )}
                      </div>
                      {task.deadline && <span className="tag tag--neutral">{formatDday(task.deadline)}</span>}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {doc.warnings.length > 0 && (
              <section className="panel">
                <h3 className="panel__title">주의할 점</h3>
                <ul className="archive-detail__list">
                  {doc.warnings.map((warning, index) => (
                    <li key={index}>
                      <span className={`tag tag--${LEVEL_TONE[warning.level]}`}>{LEVEL_LABEL[warning.level]}</span>{' '}
                      {warning.text}
                      {warning.source_kind === 'general_guide' && <span className="meta"> (일반 안내)</span>}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {doc.terms.length > 0 && (
              <section className="panel">
                <h3 className="panel__title">어려운 말</h3>
                <dl className="archive-detail__terms">
                  {doc.terms.map((term) => (
                    <div key={term.original}>
                      <dt>{term.original}</dt>
                      <dd>{term.easy}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
          </div>
        </div>
      )}

      {tab === 'original' && (
        <div className="tabpanel" role="tabpanel" id="panel-original" aria-labelledby="tab-original">
          <OriginalSection ref={originalRef} doc={doc} activeId={activePassage} onSelect={setActivePassage} />
          {doc.passages.length > 0 && (
            <section className="panel">
              <h3 className="panel__title">원문과 풀이</h3>
              <ol className="archive-detail__passages">
                {doc.passages.map((passage, index) => (
                  <li key={index}>
                    <blockquote className="evidence">{passage.text}</blockquote>
                    {passage.easy && <p className="archive-detail__easy">{passage.easy}</p>}
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
      )}

      {tab === 'ask' && (
        <div className="tabpanel" role="tabpanel" id="panel-ask" aria-labelledby="tab-ask">
          <section className="panel">
            <AskPanel
              context={{
                docType: doc.docType,
                documents: [],
                // 보관한(개인정보를 가린) 원문 구간으로 묻습니다.
                passages: askPassagesOf(doc),
                tables: doc.tables ?? [],
                suggestions: [],
              }}
              turns={doc.questions ?? []}
              onAnswered={(turn) => void addQuestion(doc.id, turn)}
              onSelect={
                doc.original && doc.sourcePassages
                  ? (askId) => {
                      const target = sourcePassageId(doc, askId);
                      if (target) showInOriginal(target);
                    }
                  : undefined
              }
            />
          </section>
        </div>
      )}

      {tab === 'reply' && (
        <div className="tabpanel" role="tabpanel" id="panel-reply" aria-labelledby="tab-reply">
          <section className="panel">
            <p className="meta">이 문서 내용을 교수님·학생·기관에 알리거나 회신할 글의 초안을 만들어요.</p>
            <ReplyPanel
              source={{
                docType: doc.docType,
                summary: doc.summary,
                keyPoints: doc.keyPoints ?? [],
                tasks: doc.tasks.map((task) => ({ action: task.action, deadline: task.deadline })),
              }}
            />
          </section>
        </div>
      )}
    </div>
  );
}

/**
 * 정리: 폴더 고르기와 키워드 고치기.
 * 키워드는 AI가 분석할 때 만든 것에 사용자가 더하거나 뺄 수 있고, 폴더는 끌어 놓기 대신 여기서도 옮길 수 있습니다.
 */
function Organizer({ doc, folders }: { doc: SavedDocument; folders: string[] }) {
  const [adding, setAdding] = useState('');

  const changeFolder = async (value: string) => {
    if (value === '__new') {
      const name = window.prompt('새 폴더 이름');
      const created = name ? await createFolder(name) : null;
      if (created) await moveToFolder(doc.id, created);
      return;
    }
    await moveToFolder(doc.id, value || null);
  };

  const addKeyword = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!adding.trim()) return;
    await setKeywords(doc.id, [...doc.keywords, adding]);
    setAdding('');
  };

  return (
    <div className="organizer">
      <label className="organizer__folder">
        <span className="meta">폴더</span>
        <select className="field" value={doc.folder ?? ''} onChange={(event) => void changeFolder(event.target.value)}>
          <option value="">분류 안 됨</option>
          {folders.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
          <option value="__new">+ 새 폴더…</option>
        </select>
      </label>
      <ul className="organizer__keywords" aria-label="키워드">
        {doc.keywords.map((keyword) => (
          <li key={keyword} className="keyword organizer__keyword">
            #{keyword}
            <button
              type="button"
              aria-label={`${keyword} 키워드 빼기`}
              onClick={() => void setKeywords(doc.id, doc.keywords.filter((item) => item !== keyword))}
            >
              ×
            </button>
          </li>
        ))}
        <li>
          <form className="organizer__add" onSubmit={addKeyword}>
            <label className="sr-only" htmlFor="add-keyword">
              키워드 더하기
            </label>
            <input
              id="add-keyword"
              className="field"
              value={adding}
              maxLength={20}
              onChange={(event) => setAdding(event.target.value)}
              placeholder="+ 키워드"
            />
          </form>
        </li>
      </ul>
    </div>
  );
}

function EditForm({ doc, onDone }: { doc: SavedDocument; onDone: () => void }) {
  const [title, setTitle] = useState(doc.title);
  const [memo, setMemo] = useState(doc.memo);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    await updateDocument(doc.id, (current) => ({
      ...current,
      title: maskText(title.trim() || current.docType),
      memo: maskText(memo),
    }));
    onDone();
  };

  return (
    <form className="panel" onSubmit={save}>
      <div>
        <label className="field-label" htmlFor="edit-title">
          이름
        </label>
        <input
          id="edit-title"
          className="field save-panel__field"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div>
        <label className="field-label" htmlFor="edit-memo">
          메모
        </label>
        <textarea
          id="edit-memo"
          className="field save-panel__field"
          rows={3}
          value={memo}
          onChange={(e) => setMemo(e.target.value)}
        />
      </div>
      <p className="meta">전화번호·주민등록번호를 적어도 가려서 저장돼요.</p>
      <div className="save-panel__actions">
        <button type="submit" className="button button--primary">
          저장
        </button>
        <button type="button" className="button button--quiet" onClick={onDone}>
          취소
        </button>
      </div>
    </form>
  );
}
