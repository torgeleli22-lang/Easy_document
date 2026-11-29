import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ScheduleItem } from '@/lib/archive';
import { daysUntil, toIso, todayIso } from '@/lib/date';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

/** 처음에 그려 둘 범위 (오늘이 든 달 기준 앞뒤 개월 수) */
const INITIAL_RANGE = 6;
/** 끝에 가까워지면 한 번에 더 붙일 개월 수 */
const EXTEND_BY = 6;
/** 위·아래 끝에서 이만큼(px) 안으로 들어오면 달을 더 붙입니다 */
const EDGE = 400;

interface Props {
  items: ScheduleItem[];
  selectedDate: string | null;
  onSelect: (isoDate: string | null) => void;
}

const firstOfMonth = (date: Date) => new Date(date.getFullYear(), date.getMonth(), 1);
const addMonths = (date: Date, months: number) =>
  new Date(date.getFullYear(), date.getMonth() + months, 1);
const monthKey = (date: Date) => toIso(date).slice(0, 7);
const monthLabel = (date: Date) => `${date.getFullYear()}년 ${date.getMonth() + 1}월`;

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 달력. 달들을 위아래로 이어 붙여 두고, 마우스 휠·트랙패드·손가락으로 스크롤해서 넘깁니다.
 *
 * 맨 위 제목은 지금 보고 있는 달을 따라 바뀌고, 위·아래 끝에 가까워지면 앞뒤 달을 더 그려서
 * 끝없이 이어집니다. 버튼(이전 달·다음 달·오늘)은 그 달로 부드럽게 스크롤합니다.
 */
export function MonthCalendar({ items, selectedDate, onSelect }: Props) {
  const thisMonth = useMemo(() => firstOfMonth(new Date()), []);
  /** 그려 둔 범위: thisMonth 기준 [from, to] 개월 */
  const [range, setRange] = useState({ from: -INITIAL_RANGE, to: INITIAL_RANGE });
  const [visible, setVisible] = useState(thisMonth);

  const scrollerRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef(new Map<string, HTMLElement>());
  /** 위에 달을 붙이기 직전의 전체 높이. 붙인 뒤 그만큼 스크롤을 내려 보던 자리를 지킵니다 */
  const prependFrom = useRef<number | null>(null);
  /**
   * 버튼으로 이동하는 부드러운 스크롤이 진행 중인지.
   * 그동안 달을 붙이면 스크롤 위치를 고치느라 이동이 중간에 끊기므로 잠시 멈춥니다.
   */
  const jumping = useRef(false);
  const today = todayIso();

  const byDate = useMemo(() => {
    const map = new Map<string, ScheduleItem[]>();
    for (const item of items) {
      const key = item.task.deadline!;
      map.set(key, [...(map.get(key) ?? []), item]);
    }
    return map;
  }, [items]);

  const months = useMemo(
    () =>
      Array.from({ length: range.to - range.from + 1 }, (_, index) =>
        addMonths(thisMonth, range.from + index),
      ),
    [range, thisMonth],
  );

  const scrollToMonth = useCallback((month: Date, smooth: boolean) => {
    const scroller = scrollerRef.current;
    const section = sectionRefs.current.get(monthKey(month));
    if (!scroller || !section) return;
    // 멀리(화면 세 개 넘게) 갈 때는 바로 이동합니다. 몇 달을 천천히 흘러가면 답답하고 도착도 늦습니다.
    const far = Math.abs(section.offsetTop - scroller.scrollTop) > scroller.clientHeight * 3;
    const animate = smooth && !far && !prefersReducedMotion();
    if (animate) {
      jumping.current = true;
      const done = () => {
        if (!jumping.current) return;
        jumping.current = false;
        scroller.dispatchEvent(new Event('scroll')); // 멈춘 자리 기준으로 제목·달 붙이기를 다시 맞춤
      };
      scroller.addEventListener('scrollend', done, { once: true });
      window.setTimeout(done, 1000); // scrollend를 모르는 브라우저를 위한 대비
    }
    scroller.scrollTo({ top: section.offsetTop, behavior: animate ? 'smooth' : 'auto' });
  }, []);

  // 처음에는 이번 달이 맨 위에 오게 합니다
  useLayoutEffect(() => {
    scrollToMonth(thisMonth, false);
  }, [scrollToMonth, thisMonth]);

  // 위에 달을 붙였으면, 늘어난 높이만큼 내려서 보던 달이 그대로 보이게 합니다
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || prependFrom.current === null) return;
    scroller.scrollTop += scroller.scrollHeight - prependFrom.current;
    prependFrom.current = null;
  }, [range.from]);

  const handleScroll = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    // 지금 맨 위에 걸쳐 있는 달을 제목에 보여줍니다
    const top = scroller.scrollTop + 1;
    let current = months[0];
    for (const month of months) {
      const section = sectionRefs.current.get(monthKey(month));
      if (section && section.offsetTop <= top) current = month;
    }
    setVisible((previous) => (monthKey(previous) === monthKey(current) ? previous : current));

    // 끝에 가까우면 달을 더 붙입니다 (버튼으로 이동하는 중에는 멈춤)
    if (jumping.current) return;
    if (scroller.scrollTop < EDGE && prependFrom.current === null) {
      prependFrom.current = scroller.scrollHeight;
      setRange((previous) => ({ ...previous, from: previous.from - EXTEND_BY }));
    } else if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < EDGE) {
      setRange((previous) => ({ ...previous, to: previous.to + EXTEND_BY }));
    }
  }, [months]);

  // 그려 둔 범위가 바뀐 직후에도 제목을 한 번 맞춥니다
  useEffect(() => {
    handleScroll();
  }, [handleScroll]);

  const go = (offset: number) => {
    const target = addMonths(visible, offset);
    const key = monthKey(target);
    if (!sectionRefs.current.has(key)) {
      setRange((previous) => ({
        from: Math.min(previous.from, previous.from + offset),
        to: Math.max(previous.to, previous.to + offset),
      }));
      requestAnimationFrame(() => scrollToMonth(target, true));
      return;
    }
    scrollToMonth(target, true);
  };

  return (
    <div className="month">
      <div className="month__bar">
        <button type="button" className="month__nav" onClick={() => go(-1)} aria-label="이전 달">
          ‹
        </button>
        <h2 className="month__label title" aria-live="polite">
          {monthLabel(visible)}
        </h2>
        <button type="button" className="month__nav" onClick={() => go(1)} aria-label="다음 달">
          ›
        </button>
        <button
          type="button"
          className="button button--quiet month__today"
          onClick={() => {
            scrollToMonth(thisMonth, true);
            onSelect(today);
          }}
        >
          오늘
        </button>
      </div>

      <div className="month__weekdays" aria-hidden="true">
        {WEEKDAYS.map((weekday, index) => (
          <div
            key={weekday}
            className={`month__weekday${index === 0 ? ' month__weekday--sun' : ''}`}
          >
            {weekday}
          </div>
        ))}
      </div>

      <div
        ref={scrollerRef}
        className="month__scroller"
        onScroll={handleScroll}
        tabIndex={0}
        aria-label="달력. 위아래로 스크롤해 다른 달을 볼 수 있어요"
      >
        {months.map((month) => (
          <section
            key={monthKey(month)}
            ref={(element) => {
              if (element) sectionRefs.current.set(monthKey(month), element);
              else sectionRefs.current.delete(monthKey(month));
            }}
            className="month__section"
            aria-label={monthLabel(month)}
          >
            <h3 className="month__section-label">{monthLabel(month)}</h3>
            <MonthGrid
              month={month}
              byDate={byDate}
              today={today}
              selectedDate={selectedDate}
              onSelect={onSelect}
            />
          </section>
        ))}
      </div>
      <p className="month__hint meta">
        휠이나 손가락으로 위아래로 스크롤하면 다른 달을 볼 수 있어요
      </p>
    </div>
  );
}

interface GridProps {
  month: Date;
  byDate: Map<string, ScheduleItem[]>;
  today: string;
  selectedDate: string | null;
  onSelect: (isoDate: string | null) => void;
}

/** 한 달. 이어 붙여 보여주므로 다른 달 날짜는 그리지 않고 빈칸으로 둡니다 */
function MonthGrid({ month, byDate, today, selectedDate, onSelect }: GridProps) {
  const cells = useMemo(() => {
    const blanks = month.getDay();
    const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    return [
      ...Array.from({ length: blanks }, () => null),
      ...Array.from({ length: days }, (_, index) => {
        const date = new Date(month.getFullYear(), month.getMonth(), index + 1);
        return { iso: toIso(date), day: index + 1, weekday: date.getDay() };
      }),
    ];
  }, [month]);

  return (
    <div className="month__grid">
      {cells.map((cell, index) => {
        if (!cell)
          return <div key={`blank-${index}`} className="month__blank" aria-hidden="true" />;

        const dayItems = byDate.get(cell.iso) ?? [];
        const openItems = dayItems.filter((item) => !item.task.done);
        const urgent = openItems.length > 0 && daysUntil(cell.iso) <= 3;
        const classes = [
          'month__cell',
          cell.iso === today ? 'month__cell--today' : '',
          cell.iso === selectedDate ? 'month__cell--selected' : '',
          urgent ? 'month__cell--urgent' : '',
          cell.weekday === 0 ? 'month__cell--sun' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const label = `${cell.iso}${dayItems.length ? `, 마감 ${dayItems.length}건` : ''}`;

        return (
          <button
            key={cell.iso}
            type="button"
            className={classes}
            aria-label={label}
            aria-pressed={cell.iso === selectedDate}
            onClick={() => onSelect(cell.iso === selectedDate ? null : cell.iso)}
          >
            <span className="month__day">{cell.day}</span>
            {dayItems.length > 0 && (
              <span className="month__items" aria-hidden="true">
                {dayItems.slice(0, 2).map((item) => (
                  <span
                    key={item.task.id}
                    className={`month__item${item.task.done ? ' month__item--done' : ''}`}
                  >
                    {item.task.action}
                  </span>
                ))}
                {dayItems.length > 2 && <span className="month__more">+{dayItems.length - 2}</span>}
                <span className="month__dots">
                  {dayItems.slice(0, 3).map((item) => (
                    <span
                      key={item.task.id}
                      className={`month__dot${item.task.done ? ' month__dot--done' : ''}`}
                    />
                  ))}
                </span>
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
