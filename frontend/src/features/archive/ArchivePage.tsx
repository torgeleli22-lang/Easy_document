import { useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useMatch, useOutletContext } from 'react-router-dom';
import {
  excerpt,
  exportBackup,
  importBackup,
  searchDocuments,
  useArchive,
  type SavedDocument,
} from '@/lib/archive';
import { daysUntil, formatDate, toIso } from '@/lib/date';
import { downloadBlob } from '@/lib/download';
import { useIntake } from '@/state/IntakeContext';
import { MultiAsk } from './MultiAsk';
import './archive.css';

type KindFilter = 'all' | 'deadline' | 'reference';

const KIND_OPTIONS: { value: KindFilter; label: string }[] = [
  { value: 'all', label: '전체' },
  { value: 'deadline', label: '기한 있음' },
  { value: 'reference', label: '참고용' },
];

const hasDeadline = (doc: SavedDocument) => doc.tasks.some((task) => task.deadline);

/** 문서 종류별 색 (목록 왼쪽 띠, 상세 머리말 점). 파일철 색을 그대로 이어 씁니다 */
export const CATEGORY_TONE: Record<SavedDocument['category'], { tone: string; label: string }> = {
  notice: { tone: 'sky', label: '공문' },
  contract: { tone: 'rose', label: '계약' },
  informational: { tone: 'lemon', label: '참고' },
  statute: { tone: 'lime', label: '규정' },
  unknown: { tone: 'lilac', label: '문서' },
};

/**
 * 가장 가까운 기한을 D-day로. 지난 기한만 있으면 "지남", 기한이 없으면 null.
 * 빨강은 사흘 안에 오는 기한에만 씁니다.
 */
export function nearestDday(doc: SavedDocument): { label: string; urgent: boolean } | null {
  const days = doc.tasks
    .filter((task) => task.deadline)
    .map((task) => daysUntil(task.deadline!))
    .sort((a, b) => a - b);
  if (days.length === 0) return null;
  const upcoming = days.find((day) => day >= 0);
  if (upcoming === undefined) return { label: '지남', urgent: false };
  return { label: upcoming === 0 ? 'D-day' : `D-${upcoming}`, urgent: upcoming <= 3 };
}

/** 목록에서 고른 "질문에 포함" 문서를 오른쪽 화면과 나눠 씁니다 */
interface WorkspaceContext {
  documents: SavedDocument[];
  picked: string[];
  setPicked: (ids: string[]) => void;
}

export function useWorkspace() {
  return useOutletContext<WorkspaceContext>();
}

/**
 * 보관함 업무 화면.
 *
 * 왼쪽에 문서 목록(검색, 가까운 기한, 종류 색), 오른쪽에 고른 문서의 상세나 전체 요약을 둡니다.
 * 좁은 화면에서는 목록이 한 화면이고, 문서를 누르면 상세가 한 화면이 됩니다.
 */
export function Workspace() {
  const documents = useArchive();
  const detail = useMatch('/archive/:id');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  /** "질문에 포함"으로 고른 문서 id */
  const [picked, setPicked] = useState<string[]>([]);

  const results = useMemo(() => {
    if (!documents) return [];
    return searchDocuments(documents, query, 'all').filter((doc) => {
      if (kind === 'deadline') return hasDeadline(doc);
      if (kind === 'reference') return !hasDeadline(doc);
      return true;
    });
  }, [documents, query, kind]);

  if (documents === null) return <div className="workspace" aria-busy="true" />;

  const togglePick = (id: string) =>
    setPicked(picked.includes(id) ? picked.filter((item) => item !== id) : [...picked, id]);

  return (
    <div className={`workspace${detail ? ' workspace--detail' : ''}`}>
      <section className="doclist" aria-label="보관한 문서 목록">
        <div className="doclist__head">
          <h1 className="doclist__title">
            보관함 <span className="doclist__count">{documents.length}</span>
          </h1>
          <span className="meta">최근 본 순</span>
        </div>

        {/* 좁은 화면에서는 목록 위에 요약 숫자를 둡니다 (넓은 화면은 오른쪽 요약 화면에) */}
        {!detail && documents.length > 0 && (
          <div className="doclist__stats">
            <ArchiveStats documents={documents} />
          </div>
        )}

        <div className="doclist__search">
          <label htmlFor="archive-query" className="sr-only">
            문서 검색
          </label>
          <input
            id="archive-query"
            type="search"
            className="field"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="문서 검색"
            autoComplete="off"
          />
          <div className="filter" role="group" aria-label="문서 종류">
            {KIND_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className="filter__chip"
                aria-pressed={option.value === kind}
                onClick={() => setKind(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        {documents.length === 0 ? (
          <EmptyArchive />
        ) : results.length === 0 ? (
          <p className="doclist__none">찾는 문서가 없어요. 다른 낱말로 찾아보세요.</p>
        ) : (
          <ul className="doclist__items">
            {results.map((doc) => (
              <DocItem
                key={doc.id}
                doc={doc}
                query={query}
                picked={picked.includes(doc.id)}
                onTogglePick={() => togglePick(doc.id)}
              />
            ))}
          </ul>
        )}
      </section>

      <div className="workspace__main">
        <Outlet context={{ documents, picked, setPicked } satisfies WorkspaceContext} />
      </div>
    </div>
  );
}

function DocItem({
  doc,
  query,
  picked,
  onTogglePick,
}: {
  doc: SavedDocument;
  query: string;
  picked: boolean;
  onTogglePick: () => void;
}) {
  const dday = nearestDday(doc);
  const { tone } = CATEGORY_TONE[doc.category] ?? CATEGORY_TONE.unknown;
  const snippet = query.trim() ? excerpt(doc, query) : null;

  return (
    <li className={`docitem docitem--${tone}`}>
      <NavLink to={`/archive/${doc.id}`} className={({ isActive }) => `docitem__link${isActive ? ' is-active' : ''}`}>
        <span className={`docitem__dday${dday?.urgent ? ' is-urgent' : ''}`}>{dday ? dday.label : '참고'}</span>
        <span className="docitem__body">
          <span className="docitem__title">{doc.title}</span>
          <span className="docitem__meta">
            {doc.docType !== doc.title ? `${doc.docType} · ` : ''}
            {formatDate(toIso(new Date(doc.savedAt)))} 저장
            {(doc.questions?.length ?? 0) > 0 && ` · 질문 ${doc.questions!.length}`}
          </span>
          {snippet && <span className="docitem__snippet">{snippet}</span>}
        </span>
      </NavLink>
      <label className="docitem__pick" title="여러 문서에 함께 질문할 때 고르세요">
        <input type="checkbox" checked={picked} onChange={onTogglePick} />
        <span className="sr-only">{doc.title} </span>질문에 포함
      </label>
    </li>
  );
}

function EmptyArchive() {
  const { open } = useIntake();
  return (
    <div className="doclist__empty">
      <p>
        아직 보관한 문서가 없어요. 문서를 맡겨 점검한 뒤 <strong>보관함에 저장</strong>하면 여기에 모여요.
      </p>
      <button type="button" className="button button--primary" onClick={open}>
        첫 문서 맡기기
      </button>
    </div>
  );
}

/** 보관함 요약 숫자. 지금 있는 데이터로만 셉니다 (처리 상태 같은 없는 기능은 만들지 않음) */
function ArchiveStats({ documents }: { documents: SavedDocument[] }) {
  // 문서에 적힌 기한 중 오늘부터 7일 안에 오는 것
  const soon = documents
    .flatMap((doc) => doc.tasks)
    .filter((task) => task.deadline && daysUntil(task.deadline) >= 0 && daysUntil(task.deadline) <= 7).length;
  const questions = documents.reduce((sum, doc) => sum + (doc.questions?.length ?? 0), 0);
  const stats = [
    { label: '7일 안 기한', value: soon, tone: soon > 0 ? ' stat--urgent' : '' },
    { label: '보관한 문서', value: documents.length, tone: '' },
    { label: '문서에 한 질문', value: questions, tone: '' },
  ];
  return (
    <dl className="stats">
      {stats.map((stat) => (
        <div key={stat.label} className={`stat${stat.tone}`}>
          <dt>{stat.label}</dt>
          <dd>{stat.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * 문서를 고르지 않았을 때의 오른쪽 화면: 요약 숫자, 여러 문서에 질문하기, 백업.
 */
export function ArchiveOverview() {
  const { documents, picked } = useWorkspace();
  const [backupMessage, setBackupMessage] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const { open } = useIntake();

  const handleExport = async () => {
    downloadBlob(await exportBackup(), `쉬운말 보관함 백업 ${toIso(new Date())}.json`);
    setBackupMessage('백업 파일을 내려받았어요. 다른 기기에서 "백업 불러오기"로 옮길 수 있어요.');
  };

  const handleImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const count = await importBackup(file);
      setBackupMessage(`문서 ${count}건을 불러왔어요.`);
    } catch {
      setBackupMessage('쉬운말 백업 파일이 아니라서 불러오지 못했어요.');
    }
  };

  return (
    <div className="pane">
      <header className="pane__head">
        <p className="pane__meta">이 기기에 보관한 문서 {documents.length}건</p>
        <h2 className="pane__title">한눈에 보기</h2>
      </header>

      {documents.length > 0 ? (
        <>
          <div className="pane__stats">
            <ArchiveStats documents={documents} />
          </div>
          <MultiAsk
            selected={picked
              .map((id) => documents.find((doc) => doc.id === id))
              .filter((doc): doc is SavedDocument => Boolean(doc))}
            all={documents}
          />
        </>
      ) : (
        <section className="panel">
          <h3 className="panel__title">문서를 맡겨 시작하세요</h3>
          <p>사진·PDF·글을 맡기면 쉬운 말로 풀고, 보관해 두면 나중에 여러 문서를 골라 물어볼 수 있어요.</p>
          <div>
            <button type="button" className="button button--primary" onClick={open}>
              문서 맡기기
            </button>
          </div>
        </section>
      )}

      <section className="panel archive__backup" aria-labelledby="backup-title">
        <h3 id="backup-title" className="panel__title">
          보관함은 이 기기에만 있어요
        </h3>
        <p className="meta">
          서버에 올리지 않기 때문에, 브라우저 기록을 지우거나 기기를 바꾸면 사라져요. 가끔 백업 파일로 받아 두세요.
        </p>
        <div className="archive__backup-actions">
          <button type="button" className="button button--secondary" onClick={handleExport}>
            백업 파일 내려받기
          </button>
          <button type="button" className="button button--secondary" onClick={() => fileRef.current?.click()}>
            백업 불러오기
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" onChange={handleImport} />
        </div>
        <p className="meta" role="status">
          {backupMessage}
        </p>
      </section>
    </div>
  );
}
