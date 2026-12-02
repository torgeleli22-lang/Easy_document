import { useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useMatch, useNavigate, useOutletContext, useSearchParams } from 'react-router-dom';
import {
  createFolder,
  deleteFolder,
  excerpt,
  exportBackup,
  importBackup,
  keywordCounts,
  moveToFolder,
  searchDocuments,
  sortDocuments,
  useArchive,
  useFolders,
  type SavedDocument,
  type SortKey,
} from '@/lib/archive';
import { daysUntil, formatDate, toIso } from '@/lib/date';
import { downloadBlob } from '@/lib/download';
import { useIntake } from '@/state/IntakeContext';
import { CalendarView } from './CalendarView';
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

/** 끌어 옮길 때 문서 id를 실어 보내는 형식 */
const DRAG_TYPE = 'application/x-easydoc-id';

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'viewed', label: '최근 본 순' },
  { value: 'saved', label: '저장한 날 순' },
  { value: 'name', label: '가나다순' },
  { value: 'deadline', label: '기한 가까운 순' },
];

/** 폴더 거르기: 전체, 분류 안 됨, 또는 폴더 이름 */
type FolderFilter = { kind: 'all' } | { kind: 'none' } | { kind: 'folder'; name: string };

/**
 * 보관함 업무 화면.
 *
 * 왼쪽: 폴더(문서를 끌어 놓아 옮김), 검색, 정렬·키워드·종류 거르기, 목록/캘린더 보기 전환, 문서 목록.
 * 오른쪽: 고른 문서의 상세, 아무것도 고르지 않았으면 요약 화면(캘린더 보기면 캘린더).
 * 좁은 화면에서는 목록이 한 화면이고, 문서를 누르면 상세가 한 화면이 됩니다.
 */
export function Workspace() {
  const documents = useArchive();
  const folders = useFolders(documents);
  const detail = useMatch('/archive/:id');
  const [searchParams, setSearchParams] = useSearchParams();
  const view = searchParams.get('view') === 'calendar' ? 'calendar' : 'list';
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [sort, setSort] = useState<SortKey>('viewed');
  const [keyword, setKeyword] = useState('');
  const [folder, setFolder] = useState<FolderFilter>({ kind: 'all' });
  /** "질문에 포함"으로 고른 문서 id */
  const [picked, setPicked] = useState<string[]>([]);
  /** 검색을 고른 문서 안에서만 할지 */
  const [searchOnlyPicked, setSearchOnlyPicked] = useState(false);

  const results = useMemo(() => {
    if (!documents) return [];
    // 낱말로 찾을 때는 기본으로 모든 문서에서 찾습니다(폴더·키워드·종류 거르기와 상관없이).
    // "특정 문서에서만 검색"을 켜면 고른 문서 안에서만 찾습니다.
    if (query.trim()) {
      const pool = searchOnlyPicked && picked.length > 0 ? documents.filter((doc) => picked.includes(doc.id)) : documents;
      const found = searchDocuments(pool, query);
      return sort === 'viewed' ? found : sortDocuments(found, sort);
    }
    const found = documents.filter((doc) => {
      if (kind === 'deadline' && !hasDeadline(doc)) return false;
      if (kind === 'reference' && hasDeadline(doc)) return false;
      if (keyword && !doc.keywords.includes(keyword)) return false;
      if (folder.kind === 'none' && doc.folder) return false;
      if (folder.kind === 'folder' && doc.folder !== folder.name) return false;
      return true;
    });
    return sortDocuments(found, sort);
  }, [documents, query, kind, keyword, folder, sort, searchOnlyPicked, picked]);

  const keywords = useMemo(() => keywordCounts(documents ?? []).slice(0, 40), [documents]);

  if (documents === null) return <div className="workspace" aria-busy="true" />;

  const setView = (next: 'list' | 'calendar') => {
    const params = new URLSearchParams(searchParams);
    if (next === 'calendar') params.set('view', 'calendar');
    else params.delete('view');
    setSearchParams(params, { replace: true });
  };

  // 저장한 날 순이면 날짜마다 묶어 보여줍니다 (일자별 보기)
  const groups =
    sort === 'saved'
      ? results.reduce<{ label: string; docs: SavedDocument[] }[]>((acc, doc) => {
          const label = formatDate(toIso(new Date(doc.savedAt)));
          const last = acc[acc.length - 1];
          if (last?.label === label) last.docs.push(doc);
          else acc.push({ label, docs: [doc] });
          return acc;
        }, [])
      : [{ label: '', docs: results }];

  return (
    <div className={`workspace${detail ? ' workspace--detail' : ''}${view === 'calendar' ? ' workspace--calendar' : ''}`}>
      <section className="doclist" aria-label="보관한 문서 목록">
        <div className="doclist__head">
          <h1 className="doclist__title">
            보관함 <span className="doclist__count">{documents.length}</span>
          </h1>
          <SearchExpander
            value={query}
            onChange={setQuery}
            onlyPicked={searchOnlyPicked}
            onOnlyPicked={setSearchOnlyPicked}
            picker={
              <ScopePicker
                documents={documents}
                folders={folders}
                picked={picked}
                onChange={setPicked}
                compact
              />
            }
            pickedCount={picked.length}
          />
          <div className="segmented" role="group" aria-label="보기 방식">
            <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>
              목록
            </button>
            <button type="button" aria-pressed={view === 'calendar'} onClick={() => setView('calendar')}>
              캘린더
            </button>
          </div>
        </div>

        {/* 좁은 화면에서는 목록 위에 요약 숫자를 둡니다 (넓은 화면은 오른쪽 요약 화면에) */}
        {!detail && view === 'list' && documents.length > 0 && (
          <div className="doclist__stats">
            <ArchiveStats documents={documents} />
          </div>
        )}

        {documents.length > 0 && (
          <FolderBar documents={documents} folders={folders} current={folder} onChange={setFolder} />
        )}

        <div className="doclist__search">
          <div className="doclist__selects">
            <label className="sr-only" htmlFor="archive-sort">
              정렬
            </label>
            <select id="archive-sort" className="field" value={sort} onChange={(event) => setSort(event.target.value as SortKey)}>
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <label className="sr-only" htmlFor="archive-keyword">
              키워드
            </label>
            <select id="archive-keyword" className="field" value={keyword} onChange={(event) => setKeyword(event.target.value)}>
              <option value="">키워드 전체</option>
              {keywords.map((item) => (
                <option key={item.keyword} value={item.keyword}>
                  #{item.keyword} ({item.count})
                </option>
              ))}
            </select>
          </div>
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
          <p className="doclist__none">조건에 맞는 문서가 없어요. 거르기를 바꿔 보세요.</p>
        ) : (
          <div className="doclist__items">
            {query.trim() && (
              <p className="doclist__hint meta">
                {searchOnlyPicked && picked.length > 0 ? `고른 문서 ${picked.length}건` : '모든 문서'}에서 "{query.trim()}"로
                찾은 문서 {results.length}건
              </p>
            )}
            <p className="doclist__hint meta">문서를 끌어서 위의 폴더에 놓으면 옮겨져요.</p>
            {groups.map((group) => (
              <div key={group.label || 'all'}>
                {group.label && <h2 className="doclist__group">{group.label}</h2>}
                <ul>
                  {group.docs.map((doc) => (
                    <DocItem key={doc.id} doc={doc} query={query} />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="workspace__main">
        {view === 'calendar' && !detail ? (
          <CalendarView documents={results} />
        ) : (
          <Outlet context={{ documents, picked, setPicked } satisfies WorkspaceContext} />
        )}
      </div>
    </div>
  );
}

/**
 * 돋보기 아이콘을 가리키거나 누르면 펼쳐지는 검색창.
 * - 기본은 모든 문서에서 찾고, "특정 문서에서만"을 켜면 아래에 문서·폴더 고르기가 펼쳐집니다.
 * - 안을 누르거나 글자가 있는 동안에는 펼쳐진 채로 있고, Esc로 지우고 접습니다.
 */
function SearchExpander({
  value,
  onChange,
  onlyPicked,
  onOnlyPicked,
  picker,
  pickedCount,
}: {
  value: string;
  onChange: (next: string) => void;
  onlyPicked: boolean;
  onOnlyPicked: (next: boolean) => void;
  picker: React.ReactNode;
  pickedCount: number;
}) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const expanded = open || value.length > 0;
  const focusInside = () => Boolean(boxRef.current?.contains(document.activeElement));

  return (
    <div
      ref={boxRef}
      className={`search-x${expanded ? ' is-open' : ''}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => !focusInside() && setOpen(false)}
      onBlur={(event) => {
        if (!boxRef.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
      onKeyDown={(event) => {
        // 범위 버튼에 초점이 있어도 Esc 한 번이면 검색을 비우고 접습니다.
        if (event.key === 'Escape') {
          onChange('');
          (document.activeElement as HTMLElement | null)?.blur();
          setOpen(false);
        }
      }}
    >
      <div className="search-x__bar">
        <button
          type="button"
          className="search-x__icon"
          aria-label="문서 검색"
          aria-expanded={expanded}
          onClick={() => {
            setOpen(true);
            inputRef.current?.focus();
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
        </button>
        <label htmlFor="archive-query" className="sr-only">
          문서 내용 검색
        </label>
        <input
          ref={inputRef}
          id="archive-query"
          type="search"
          className="search-x__input"
          value={value}
          tabIndex={expanded ? 0 : -1}
          onFocus={() => setOpen(true)}
          onChange={(event) => onChange(event.target.value)}
          placeholder={onlyPicked && pickedCount > 0 ? `고른 문서 ${pickedCount}건에서 검색` : '모든 문서에서 검색'}
          autoComplete="off"
        />
      </div>

      {/* 검색어만 남아 있을 땐 막대만 두고, 범위 고르기는 가리키거나 초점이 있을 때만 펼쳐 목록을 가리지 않습니다. */}
      {open && (
        <div className="search-x__panel">
          <div className="segmented" role="group" aria-label="검색 범위">
            <button type="button" aria-pressed={!onlyPicked} onClick={() => onOnlyPicked(false)}>
              모든 문서
            </button>
            <button type="button" aria-pressed={onlyPicked} onClick={() => onOnlyPicked(true)}>
              특정 문서에서만{pickedCount > 0 ? ` (${pickedCount})` : ''}
            </button>
          </div>
          {onlyPicked && picker}
        </div>
      )}
    </div>
  );
}

/**
 * 검색·질문 범위 고르기. 요약 화면의 질문 칸과 검색창의 "특정 문서에서만"이 같은 선택을 씁니다.
 * - 문서 목록만 쭉 보여주고, 누른 채로 끌면 지나간 문서를 한꺼번에 고르거나 풉니다(첫 줄의 반대 상태로 맞춤).
 * - 폴더를 누르면 그 폴더의 문서를 모두 고르고, 다 골라져 있으면 모두 풉니다.
 * - 아무것도 고르지 않으면 보관함 전체에서 찾습니다.
 */
function ScopePicker({
  documents,
  folders,
  picked,
  onChange,
  compact = false,
}: {
  documents: SavedDocument[];
  folders: string[];
  picked: string[];
  onChange: (ids: string[]) => void;
  /** 검색창 안에 붙이는 작은 모양 */
  compact?: boolean;
}) {
  const ordered = useMemo(() => sortDocuments(documents, 'name'), [documents]);
  const drag = useRef<{ select: boolean; seen: Set<string> } | null>(null);
  const [selection, setSelection] = useState<Set<string>>(new Set(picked));
  // 끌기가 끝날 때 최신 선택을 바깥에 알리려고 함께 들고 있습니다
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const listRef = useRef<HTMLUListElement>(null);

  // 바깥(요약 화면)과 맞춥니다
  useEffect(() => setSelection(new Set(picked)), [picked]);
  const commit = (next: Set<string>) => {
    setSelection(next);
    onChange(ordered.filter((doc) => next.has(doc.id)).map((doc) => doc.id));
  };

  const apply = (id: string) => {
    const state = drag.current;
    if (!state || state.seen.has(id)) return;
    state.seen.add(id);
    setSelection((current) => {
      const next = new Set(current);
      if (state.select) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const idAt = (x: number, y: number) =>
    (document.elementFromPoint(x, y)?.closest('[data-scope-id]') as HTMLElement | null)?.dataset.scopeId ?? null;

  // 손가락은 목록을 위아래로 밀어야 하므로 끌어 고르기 대신 누를 때 하나씩 고릅니다(click에서)
  const onPointerDown = (event: React.PointerEvent, id: string) => {
    if (event.pointerType === 'touch' || event.button !== 0) return;
    event.preventDefault();
    drag.current = { select: !selection.has(id), seen: new Set() };
    apply(id);
    listRef.current?.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent) => {
    if (!drag.current) return;
    const id = idAt(event.clientX, event.clientY);
    if (id) apply(id);
  };

  const onPointerUp = () => {
    if (!drag.current) return;
    drag.current = null;
    // 마지막 칸의 반영이 끝난 뒤에 알립니다
    requestAnimationFrame(() =>
      onChange(ordered.filter((doc) => selectionRef.current.has(doc.id)).map((doc) => doc.id)),
    );
  };

  const toggleFolder = (name: string | null) => {
    const ids = documents.filter((doc) => (name === null ? !doc.folder : doc.folder === name)).map((doc) => doc.id);
    const allIn = ids.length > 0 && ids.every((id) => selection.has(id));
    const next = new Set(selection);
    ids.forEach((id) => (allIn ? next.delete(id) : next.add(id)));
    commit(next);
  };

  const folderState = (name: string | null) => {
    const ids = documents.filter((doc) => (name === null ? !doc.folder : doc.folder === name)).map((doc) => doc.id);
    const count = ids.filter((id) => selection.has(id)).length;
    return { total: ids.length, count };
  };

  return (
    <section className={`scope${compact ? ' scope--compact' : ' panel'}`} aria-labelledby={compact ? undefined : 'scope-title'} aria-label={compact ? '검색할 문서 고르기' : undefined}>
      <div className="scope__head">
        <h3 id={compact ? undefined : 'scope-title'} className="panel__title">
          {compact ? '검색할 문서' : '검색·질문 범위 고르기'} · {selection.size > 0 ? `${selection.size}건 고름` : '고르지 않으면 전체'}
        </h3>
        <div className="scope__actions">
          <button type="button" className="button button--quiet" onClick={() => commit(new Set(documents.map((doc) => doc.id)))}>
            전체 선택
          </button>
          <button type="button" className="button button--quiet" onClick={() => commit(new Set())} disabled={selection.size === 0}>
            선택 해제
          </button>
        </div>
      </div>

      <div className="scope__folders" role="group" aria-label="폴더로 고르기">
        {[null, ...folders].map((name) => {
          const { total, count } = folderState(name);
          if (total === 0) return null;
          return (
            <button
              key={name ?? '__none'}
              type="button"
              className="filter__chip"
              aria-pressed={count === total}
              onClick={() => toggleFolder(name)}
            >
              📁 {name ?? '분류 안 됨'} {count > 0 && count < total ? `${count}/${total}` : total}
            </button>
          );
        })}
      </div>

      {!compact && (
        <p className="meta">
          마우스로 누른 채 위아래로 끌면 여러 문서를 한꺼번에 고르거나 풀 수 있어요. 휴대폰에서는 눌러서 하나씩 골라요.
        </p>
      )}
      <ul
        ref={listRef}
        className="scope__list"
        aria-label="문서 목록"
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {ordered.map((doc) => {
          const checked = selection.has(doc.id);
          return (
            <li
              key={doc.id}
              data-scope-id={doc.id}
              className={`scope__item${checked ? ' is-checked' : ''}`}
              role="checkbox"
              aria-checked={checked}
              tabIndex={0}
              onPointerDown={(event) => onPointerDown(event, doc.id)}
              onClick={(event) => {
                // 마우스는 누를 때 이미 반영했고, 손가락 누르기만 여기서 바꿉니다
                if ((event.nativeEvent as PointerEvent).pointerType !== 'touch') return;
                const next = new Set(selection);
                if (checked) next.delete(doc.id);
                else next.add(doc.id);
                commit(next);
              }}
              onKeyDown={(event) => {
                if (event.key === ' ' || event.key === 'Enter') {
                  event.preventDefault();
                  const next = new Set(selection);
                  if (checked) next.delete(doc.id);
                  else next.add(doc.id);
                  commit(next);
                }
              }}
            >
              <span className="scope__box" aria-hidden="true">
                {checked ? '✓' : ''}
              </span>
              <span className="scope__title">{doc.title}</span>
              <span className="scope__folder">{doc.folder ?? '분류 안 됨'}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * 폴더 줄. 문서를 끌어다 놓으면 그 폴더로 옮깁니다("분류 안 됨"에 놓으면 폴더에서 뺌).
 * 누르면 그 폴더의 문서만 봅니다. 끌기가 어려운 기기에서는 문서 상세의 "폴더" 선택으로 옮깁니다.
 */
function FolderBar({
  documents,
  folders,
  current,
  onChange,
}: {
  documents: SavedDocument[];
  folders: string[];
  current: FolderFilter;
  onChange: (next: FolderFilter) => void;
}) {
  const [over, setOver] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const count = (folderName: string | null) =>
    documents.filter((doc) => (folderName === null ? !doc.folder : doc.folder === folderName)).length;

  const dropProps = (key: string, target: string | null) => ({
    onDragOver: (event: React.DragEvent) => {
      if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      setOver(key);
    },
    onDragLeave: () => setOver((value) => (value === key ? null : value)),
    onDrop: (event: React.DragEvent) => {
      const id = event.dataTransfer.getData(DRAG_TYPE);
      setOver(null);
      if (!id) return;
      event.preventDefault();
      void moveToFolder(id, target);
    },
  });

  const isCurrent = (filter: FolderFilter) =>
    filter.kind === current.kind && (filter.kind !== 'folder' || (current.kind === 'folder' && current.name === filter.name));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const created = await createFolder(name);
    setName('');
    setAdding(false);
    if (created) onChange({ kind: 'folder', name: created });
  };

  const remove = async (folderName: string) => {
    if (!window.confirm(`"${folderName}" 폴더를 지울까요? 안의 문서는 지우지 않고 "분류 안 됨"으로 돌아가요.`)) return;
    await deleteFolder(folderName);
    if (current.kind === 'folder' && current.name === folderName) onChange({ kind: 'all' });
  };

  return (
    <nav className="folders" aria-label="폴더">
      <ul className="folders__list">
        <li>
          <button
            type="button"
            className={`folders__item${isCurrent({ kind: 'all' }) ? ' is-current' : ''}`}
            onClick={() => onChange({ kind: 'all' })}
          >
            <FolderGlyph /> 전체 <span className="folders__count">{documents.length}</span>
          </button>
        </li>
        <li>
          <button
            type="button"
            className={`folders__item${isCurrent({ kind: 'none' }) ? ' is-current' : ''}${over === '__none' ? ' is-over' : ''}`}
            onClick={() => onChange({ kind: 'none' })}
            {...dropProps('__none', null)}
          >
            <FolderGlyph /> 분류 안 됨 <span className="folders__count">{count(null)}</span>
          </button>
        </li>
        {folders.map((folderName) => (
          <li key={folderName} className="folders__row">
            <button
              type="button"
              className={`folders__item${isCurrent({ kind: 'folder', name: folderName }) ? ' is-current' : ''}${over === folderName ? ' is-over' : ''}`}
              onClick={() => onChange({ kind: 'folder', name: folderName })}
              {...dropProps(folderName, folderName)}
            >
              <FolderGlyph /> {folderName} <span className="folders__count">{count(folderName)}</span>
            </button>
            <button
              type="button"
              className="folders__remove"
              aria-label={`${folderName} 폴더 지우기`}
              onClick={() => void remove(folderName)}
            >
              ×
            </button>
          </li>
        ))}
        <li>
          {adding ? (
            <form className="folders__new" onSubmit={submit}>
              <label className="sr-only" htmlFor="new-folder">
                새 폴더 이름
              </label>
              <input
                id="new-folder"
                className="field"
                value={name}
                maxLength={30}
                autoFocus
                onChange={(event) => setName(event.target.value)}
                onBlur={() => !name.trim() && setAdding(false)}
                placeholder="폴더 이름"
              />
              <button type="submit" className="button button--primary button--small" disabled={!name.trim()}>
                만들기
              </button>
            </form>
          ) : (
            <button type="button" className="folders__item folders__add" onClick={() => setAdding(true)}>
              + 새 폴더
            </button>
          )}
        </li>
      </ul>
    </nav>
  );
}

function FolderGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
    </svg>
  );
}

function DocItem({ doc, query }: { doc: SavedDocument; query: string }) {
  const navigate = useNavigate();
  const [dragging, setDragging] = useState(false);
  const dday = nearestDday(doc);
  const { tone } = CATEGORY_TONE[doc.category] ?? CATEGORY_TONE.unknown;
  const snippet = query.trim() ? excerpt(doc, query) : null;

  return (
    <li
      className={`docitem docitem--${tone}${dragging ? ' is-dragging' : ''}`}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(DRAG_TYPE, doc.id);
        event.dataTransfer.setData('text/plain', doc.title);
        event.dataTransfer.effectAllowed = 'move';
        setDragging(true);
      }}
      onDragEnd={() => setDragging(false)}
    >
      <NavLink
        to={`/archive/${doc.id}`}
        className={({ isActive }) => `docitem__link${isActive ? ' is-active' : ''}`}
        draggable={false}
        onClick={(event) => {
          // 이미 열린 문서를 다시 누르면 선택을 풀고 보관함 첫 화면으로 돌아갑니다
          if (event.currentTarget.classList.contains('is-active')) {
            event.preventDefault();
            navigate('/archive');
          }
        }}
      >
        <span className={`docitem__dday${dday?.urgent ? ' is-urgent' : ''}`}>{dday ? dday.label : '참고'}</span>
        <span className="docitem__body">
          <span className="docitem__title">{doc.title}</span>
          <span className="docitem__meta">
            {doc.folder ? `📁 ${doc.folder} · ` : ''}
            {formatDate(toIso(new Date(doc.savedAt)))} 저장
            {(doc.questions?.length ?? 0) > 0 && ` · 질문 ${doc.questions!.length}`}
          </span>
          {doc.keywords.length > 0 && (
            <span className="docitem__keywords">{doc.keywords.slice(0, 3).map((keyword) => `#${keyword}`).join(' ')}</span>
          )}
          {snippet && <span className="docitem__snippet">{snippet}</span>}
        </span>
      </NavLink>
    </li>
  );
}

function EmptyArchive() {
  const { open } = useIntake();
  return (
    <div className="doclist__empty">
      <p>
        아직 보관한 문서가 없어요. 문서를 업로드해 점검한 뒤 <strong>보관함에 저장</strong>하면 여기에 모여요.
      </p>
      <button type="button" className="button button--primary" onClick={open}>
        첫 문서 업로드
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
  const { documents, picked, setPicked } = useWorkspace();
  const folders = useFolders(documents);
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
          <ScopePicker documents={documents} folders={folders} picked={picked} onChange={setPicked} />
          <MultiAsk
            selected={picked
              .map((id) => documents.find((doc) => doc.id === id))
              .filter((doc): doc is SavedDocument => Boolean(doc))}
            all={documents}
          />
        </>
      ) : (
        <section className="panel">
          <h3 className="panel__title">문서를 업로드해 시작하세요</h3>
          <p>사진·PDF·글을 맡기면 쉬운 말로 풀고, 보관해 두면 나중에 여러 문서를 골라 물어볼 수 있어요.</p>
          <div>
            <button type="button" className="button button--primary" onClick={open}>
              문서 업로드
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
