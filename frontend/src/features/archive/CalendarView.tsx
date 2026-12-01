import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { SavedDocument } from '@/lib/archive';
import { formatDate, toIso } from '@/lib/date';

/**
 * 캘린더로 보기.
 *
 * 보관한 문서를 달력에 놓아 "그때 받은 문서"나 "그날 마감인 문서"를 찾습니다.
 * - 기준: 저장한 날 / 문서에 적힌 기한 (바꿔 볼 수 있음)
 * - 왼쪽 목록의 검색·폴더·키워드·종류 거르기가 그대로 적용됩니다.
 * - 날짜를 누르면 그날의 문서를 아래에 모두 보여줍니다(좁은 화면에서는 칸에 개수만 보이므로).
 */

type Basis = 'saved' | 'deadline';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
/** 칸 안에 제목을 보여줄 최대 수. 넘으면 "+n" */
const MAX_IN_CELL = 2;

interface Entry {
  doc: SavedDocument;
  /** 기한 기준일 때 그 기한의 할 일 */
  label: string;
}

function monthStart(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

export function CalendarView({ documents }: { documents: SavedDocument[] }) {
  const [basis, setBasis] = useState<Basis>('saved');
  const [month, setMonth] = useState(() => monthStart(new Date()));
  const [selected, setSelected] = useState<string | null>(toIso(new Date()));
  const today = toIso(new Date());

  // 날짜("YYYY-MM-DD") → 그날의 문서
  const byDate = useMemo(() => {
    const map = new Map<string, Entry[]>();
    const add = (date: string, entry: Entry) => map.set(date, [...(map.get(date) ?? []), entry]);
    for (const doc of documents) {
      if (basis === 'saved') add(toIso(new Date(doc.savedAt)), { doc, label: doc.title });
      else
        for (const task of doc.tasks) {
          if (task.deadline) add(task.deadline, { doc, label: task.action });
        }
    }
    return map;
  }, [documents, basis]);

  // 달력 칸: 그달 1일이 있는 주의 일요일부터 6주
  const cells = useMemo(() => {
    const first = new Date(month);
    first.setDate(1 - first.getDay());
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(first);
      date.setDate(first.getDate() + index);
      return { iso: toIso(date), day: date.getDate(), inMonth: date.getMonth() === month.getMonth() };
    });
  }, [month]);

  const move = (delta: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + delta, 1));
  const selectedEntries = selected ? byDate.get(selected) ?? [] : [];
  const monthCount = cells.filter((cell) => cell.inMonth).reduce((sum, cell) => sum + (byDate.get(cell.iso)?.length ?? 0), 0);

  return (
    <div className="pane">
      <header className="pane__head">
        <p className="pane__meta">
          캘린더로 보기 · 이번 달 {basis === 'saved' ? '저장한 문서' : '기한'} {monthCount}건
        </p>
        <div className="pane__titlerow">
          <h2 className="pane__title">
            {month.getFullYear()}년 {month.getMonth() + 1}월
          </h2>
          <div className="pane__actions">
            <div className="segmented" role="group" aria-label="달력 기준">
              <button type="button" aria-pressed={basis === 'saved'} onClick={() => setBasis('saved')}>
                저장한 날
              </button>
              <button type="button" aria-pressed={basis === 'deadline'} onClick={() => setBasis('deadline')}>
                기한
              </button>
            </div>
            <button type="button" className="button button--secondary button--small" onClick={() => move(-1)} aria-label="이전 달">
              ‹
            </button>
            <button
              type="button"
              className="button button--secondary button--small"
              onClick={() => {
                setMonth(monthStart(new Date()));
                setSelected(today);
              }}
            >
              오늘
            </button>
            <button type="button" className="button button--secondary button--small" onClick={() => move(1)} aria-label="다음 달">
              ›
            </button>
          </div>
        </div>
      </header>

      <div className="calendar panel" role="grid" aria-label={`${month.getFullYear()}년 ${month.getMonth() + 1}월`}>
        <div className="calendar__row calendar__weekdays" role="row">
          {WEEKDAYS.map((weekday) => (
            <span key={weekday} role="columnheader">
              {weekday}
            </span>
          ))}
        </div>
        {Array.from({ length: 6 }, (_, week) => (
          <div key={week} className="calendar__row" role="row">
            {cells.slice(week * 7, week * 7 + 7).map((cell) => {
              const entries = byDate.get(cell.iso) ?? [];
              return (
                <button
                  key={cell.iso}
                  type="button"
                  role="gridcell"
                  aria-selected={selected === cell.iso}
                  aria-label={`${formatDate(cell.iso)}, ${entries.length ? `문서 ${entries.length}건` : '문서 없음'}`}
                  className={`calendar__cell${cell.inMonth ? '' : ' is-outside'}${cell.iso === today ? ' is-today' : ''}`}
                  onClick={() => setSelected(cell.iso)}
                >
                  <span className="calendar__day">{cell.day}</span>
                  {entries.slice(0, MAX_IN_CELL).map((entry, index) => (
                    <span key={index} className="calendar__chip">
                      {entry.label}
                    </span>
                  ))}
                  {entries.length > MAX_IN_CELL && <span className="calendar__more">+{entries.length - MAX_IN_CELL}</span>}
                  {entries.length > 0 && <span className="calendar__dot">{entries.length}</span>}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      {selected && (
        <section className="panel" aria-live="polite">
          <h3 className="panel__title">
            {formatDate(selected)} · {basis === 'saved' ? '저장한 문서' : '기한'} {selectedEntries.length}건
          </h3>
          {selectedEntries.length === 0 ? (
            <p className="meta">이날은 문서가 없어요.</p>
          ) : (
            <ul className="calendar__list">
              {selectedEntries.map((entry, index) => (
                <li key={index}>
                  <Link to={`/archive/${entry.doc.id}`}>{entry.doc.title}</Link>
                  {basis === 'deadline' && <span className="meta"> · {entry.label}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
