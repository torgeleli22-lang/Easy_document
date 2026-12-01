import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  excerpt,
  exportBackup,
  importBackup,
  searchDocuments,
  useArchive,
  type RecentFilter,
  type SavedDocument,
} from '@/lib/archive';
import { daysUntil, formatAgo, formatDate, toIso } from '@/lib/date';
import { downloadBlob } from '@/lib/download';
import { MultiAsk } from './MultiAsk';
import './archive.css';

type KindFilter = 'all' | 'deadline' | 'reference';

const RECENT_OPTIONS: { value: RecentFilter; label: string }[] = [
  { value: 'all', label: '전체' },
  { value: '7', label: '최근 7일 안에 본 것' },
  { value: '30', label: '최근 30일 안에 본 것' },
];

const KIND_OPTIONS: { value: KindFilter; label: string }[] = [
  { value: 'all', label: '모든 문서' },
  { value: 'deadline', label: '기한 있는 문서' },
  { value: 'reference', label: '참고용 문서' },
];

const hasDeadline = (doc: SavedDocument) => doc.tasks.some((task) => task.deadline);

/**
 * 보관함.
 *
 * "그 문서 무슨 내용이었지?", "며칠 전에 찾아봤던 그거"를 찾는 곳입니다.
 * 낱말로 찾거나, 최근에 본 순서로 훑어볼 수 있습니다. 모든 내용은 이 기기 안에만 있습니다.
 */
export function ArchivePage() {
  const documents = useArchive();
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState<RecentFilter>('all');
  const [kind, setKind] = useState<KindFilter>('all');
  const [backupMessage, setBackupMessage] = useState('');
  /** "질문에 포함"으로 고른 문서 id */
  const [picked, setPicked] = useState<string[]>([]);
  const togglePick = (id: string) =>
    setPicked((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  const fileRef = useRef<HTMLInputElement>(null);

  const results = useMemo(() => {
    if (!documents) return [];
    return searchDocuments(documents, query, recent).filter((doc) => {
      if (kind === 'deadline') return hasDeadline(doc);
      if (kind === 'reference') return !hasDeadline(doc);
      return true;
    });
  }, [documents, query, recent, kind]);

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

  if (documents === null) return <div className="container section" aria-busy="true" />;

  return (
    <div className="container section archive">
      <header>
        <span className="eyebrow">내 보관함</span>
        <h1 className="page-title title">보관한 문서</h1>
        <p className="lead">무슨 내용이었는지 낱말 하나만 떠올려도 찾을 수 있어요.</p>
      </header>

      {documents.length > 0 && <ArchiveStats documents={documents} />}

      <div className="archive__search">
        <label htmlFor="archive-query" className="sr-only">
          보관함에서 찾기
        </label>
        <input
          id="archive-query"
          type="search"
          className="field archive__query"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="예: 성적, 근로계약, 교무처, 증명서"
          autoComplete="off"
        />

        <div className="archive__filters">
          <FilterGroup
            label="언제 본 문서"
            options={RECENT_OPTIONS}
            value={recent}
            onChange={setRecent}
          />
          <FilterGroup label="문서 종류" options={KIND_OPTIONS} value={kind} onChange={setKind} />
        </div>
      </div>

      {documents.length > 0 && (
        <MultiAsk
          selected={picked.map((id) => documents.find((doc) => doc.id === id)).filter((doc): doc is SavedDocument => Boolean(doc))}
          all={documents}
        />
      )}

      {documents.length === 0 ? (
        <section className="card empty">
          <h2 className="card__title">아직 보관한 문서가 없어요</h2>
          <p>
            문서를 점검한 뒤 <strong>보관함에 저장</strong>을 누르면 여기에 모여요. 기본증명서나
            설명서처럼 기한이 없는 문서도 보관해 두면 나중에 다시 찾아볼 수 있어요.
          </p>
          <div>
            <Link to="/" className="button button--primary">
              문서 점검하러 가기
            </Link>
          </div>
        </section>
      ) : (
        <section aria-live="polite" aria-label="찾은 문서">
          <p className="meta archive__count">
            {query.trim()
              ? `"${query.trim()}"로 찾은 문서 ${results.length}건`
              : `최근에 본 순서 · ${results.length}건`}
          </p>
          {results.length === 0 ? (
            <p className="archive__none">
              찾는 문서가 없어요. 다른 낱말로 찾아보거나 기간을 넓혀 보세요.
            </p>
          ) : (
            <ul className="folder-shelf">
              {results.map((doc, index) => (
                <ArchiveCard
                  key={doc.id}
                  index={index}
                  doc={doc}
                  query={query}
                  picked={picked.includes(doc.id)}
                  onTogglePick={() => togglePick(doc.id)}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="archive__backup" aria-labelledby="backup-title">
        <h2 id="backup-title" className="archive__backup-title">
          보관함은 이 기기에만 있어요
        </h2>
        <p className="meta">
          서버에 올리지 않기 때문에, 브라우저 기록을 지우거나 기기를 바꾸면 사라져요. 가끔 백업
          파일로 받아 두세요.
        </p>
        <div className="archive__backup-actions">
          <button type="button" className="button button--secondary" onClick={handleExport}>
            백업 파일 내려받기
          </button>
          <button
            type="button"
            className="button button--secondary"
            onClick={() => fileRef.current?.click()}
          >
            백업 불러오기
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={handleImport}
          />
        </div>
        <p className="meta" role="status">
          {backupMessage}
        </p>
      </section>
    </div>
  );
}

function FilterGroup<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="filter" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="filter__chip"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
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
    { label: '보관한 문서', value: documents.length, tone: '' },
    { label: '7일 안 기한', value: soon, tone: soon > 0 ? ' stat--urgent' : '' },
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

/** 문서 종류별 파일철 색과 색인 탭 글자 */
const FOLDER_TONES: Record<SavedDocument['category'], { tone: string; tab: string }> = {
  notice: { tone: 'sky', tab: '공문' },
  contract: { tone: 'rose', tab: '계약' },
  informational: { tone: 'lemon', tab: '참고' },
  statute: { tone: 'lime', tab: '규정' },
  unknown: { tone: 'lilac', tab: '문서' },
};

/** 표지가 열리는 움직임이 끝난 뒤 상세로 넘어갑니다 */
const OPEN_MS = 420;

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 보관한 문서 하나를 파일철로 보여줍니다.
 *
 * 철 구멍이 있는 등, 흰 라벨 칸, 옆으로 튀어나온 색인 탭, 안에 꽂힌 종이로 "서류철"처럼 보이게 하고,
 * - 처음 나타날 때 차례로 올라오고,
 * - 가리키면 철이 살짝 들리며 안의 종이가 고개를 내밀고,
 * - "질문에 포함"하면 클립이 꽂히고,
 * - 누르면 표지가 열린 뒤 상세로 넘어갑니다.
 * 움직임 줄이기 설정이면 움직이지 않고 바로 넘어갑니다.
 */
function ArchiveCard({
  doc,
  query,
  picked,
  onTogglePick,
  index,
}: {
  doc: SavedDocument;
  query: string;
  picked: boolean;
  onTogglePick: () => void;
  /** 목록에서의 순서. 나타나는 순서를 조금씩 늦추는 데 씁니다 */
  index: number;
}) {
  const navigate = useNavigate();
  const [opening, setOpening] = useState(false);
  const dated = doc.tasks.filter((task) => task.deadline);
  const snippet = query.trim() ? excerpt(doc, query) : null;
  const { tone, tab } = FOLDER_TONES[doc.category] ?? FOLDER_TONES.unknown;
  const href = `/archive/${doc.id}`;

  const handleOpen = (event: React.MouseEvent<HTMLAnchorElement>) => {
    // 새 탭 열기 등은 브라우저에 맡깁니다.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0 || prefersReducedMotion()) return;
    event.preventDefault();
    setOpening(true);
    window.setTimeout(() => navigate(href), OPEN_MS);
  };

  return (
    <li className="folder-slot" style={{ '--folder-delay': `${Math.min(index, 12) * 50}ms` } as React.CSSProperties}>
      <article
        className={`folder folder--${tone}${picked ? ' is-picked' : ''}${opening ? ' is-opening' : ''}`}
        aria-label={doc.title}
      >
        <div className="folder__back" aria-hidden="true" />
        {/* 철 안에 꽂힌 종이. 가리키거나 열 때 고개를 내밉니다 */}
        <div className="folder__paper" aria-hidden="true">
          <p>{doc.summary || doc.docType}</p>
        </div>

        <Link to={href} className="folder__cover" onClick={handleOpen}>
          <span className="folder__tab">{tab}</span>
          <span className="folder__holes" aria-hidden="true" />
          <span className="folder__label folder__label--title">
            <span className="folder__title">{doc.title}</span>
            {doc.docType !== doc.title && <span className="folder__doctype">{doc.docType}</span>}
          </span>
          <span className="folder__label folder__label--meta">
            <span>
              {formatAgo(doc.viewedAt)} 봄 · {formatDate(toIso(new Date(doc.savedAt)))} 저장
            </span>
            <span className="folder__badges">
              {dated.length > 0 ? (
                <span className="tag tag--warning">기한 {dated.length}건</span>
              ) : (
                <span className="tag tag--neutral">참고용</span>
              )}
              {(doc.questions?.length ?? 0) > 0 && (
                <span className="tag tag--neutral">질문 {doc.questions!.length}</span>
              )}
            </span>
          </span>
          {snippet && <span className="folder__label folder__snippet">{snippet}</span>}
          {doc.keywords.length > 0 && (
            <span className="folder__keywords">
              {doc.keywords.slice(0, 3).map((keyword) => (
                <span key={keyword} className="folder__keyword">
                  #{keyword}
                </span>
              ))}
            </span>
          )}
        </Link>

        <button
          type="button"
          className="folder__clip"
          aria-pressed={picked}
          onClick={onTogglePick}
          title={picked ? '질문에서 빼기' : '질문에 포함'}
        >
          <span className="folder__clip-icon" aria-hidden="true" />
          {picked ? '질문에 포함됨' : '질문에 포함'}
        </button>
      </article>
    </li>
  );
}
