import { useCallback, useMemo, useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import type { ScheduleItem } from '@/lib/archive';
import { daysUntil, toIso, todayIso } from '@/lib/date';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

/** 이만큼(달력 폭 대비) 끌거나 */
const SWIPE_DISTANCE = 0.2;
/** 이 속도(px/ms)보다 빠르게 튕기면 다음 달로 넘어갑니다 */
const SWIPE_VELOCITY = 0.4;
/** 손가락이 이만큼 움직인 뒤에야 가로 끌기인지 세로 스크롤인지 정합니다 */
const DRAG_SLOP = 8;
/** 트랙패드 가로 스크롤을 이만큼 모으면 한 달 넘깁니다 */
const WHEEL_STEP = 80;

interface Props {
  items: ScheduleItem[];
  selectedDate: string | null;
  onSelect: (isoDate: string | null) => void;
}

const firstOfMonth = (date: Date) => new Date(date.getFullYear(), date.getMonth(), 1);
const addMonths = (date: Date, months: number) =>
  new Date(date.getFullYear(), date.getMonth() + months, 1);

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 달력. 좌우로 끌어서(손가락·마우스) 이전 달과 다음 달로 넘깁니다.
 *
 * 이전·이번·다음 달 세 장을 나란히 그려 두고 끄는 만큼 따라 움직이게 해서,
 * 옆 달이 미리 보이는 휴대폰 달력과 같은 느낌을 줍니다. 위아래 스크롤은 막지 않습니다.
 * 버튼·키보드(PageUp/PageDown)로도 넘길 수 있습니다.
 */
export function MonthCalendar({ items, selectedDate, onSelect }: Props) {
  const [cursor, setCursor] = useState(() => firstOfMonth(new Date()));
  /** 끄는 중인 거리(px) */
  const [dragX, setDragX] = useState(0);
  /** 손을 뗀 뒤 넘어가는 방향. 애니메이션이 끝나면 null */
  const [settling, setSettling] = useState<-1 | 0 | 1 | null>(null);

  const viewportRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    id: number;
    startX: number;
    startY: number;
    horizontal: boolean;
    lastX: number;
    lastTime: number;
    velocity: number;
  } | null>(null);
  const suppressClick = useRef(false);
  const wheel = useRef(0);
  const today = todayIso();

  const byDate = useMemo(() => {
    const map = new Map<string, ScheduleItem[]>();
    for (const item of items) {
      const key = item.task.deadline!;
      map.set(key, [...(map.get(key) ?? []), item]);
    }
    return map;
  }, [items]);

  /** 애니메이션이 끝나면 실제로 달을 바꾸고 제자리(가운데 장)로 돌립니다 */
  const finish = useCallback((direction: -1 | 0 | 1) => {
    if (direction !== 0) setCursor((current) => addMonths(current, direction));
    setDragX(0);
    setSettling(null);
  }, []);

  const go = useCallback(
    (direction: -1 | 0 | 1) => {
      if (settling !== null) return;
      if (prefersReducedMotion()) {
        finish(direction);
        return;
      }
      setSettling(direction);
    },
    [settling, finish],
  );

  // ── 끌기 ──────────────────────────────────────────────

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (settling !== null) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    drag.current = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      horizontal: false,
      lastX: event.clientX,
      lastTime: event.timeStamp,
      velocity: 0,
    };
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || state.id !== event.pointerId) return;
    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;

    if (!state.horizontal) {
      if (Math.abs(dy) > DRAG_SLOP && Math.abs(dy) > Math.abs(dx)) {
        drag.current = null; // 세로 스크롤로 보고 놓아 줍니다
        return;
      }
      if (Math.abs(dx) <= DRAG_SLOP) return;
      state.horizontal = true;
      viewportRef.current?.setPointerCapture(event.pointerId);
    }

    const elapsed = event.timeStamp - state.lastTime;
    if (elapsed > 0) state.velocity = (event.clientX - state.lastX) / elapsed;
    state.lastX = event.clientX;
    state.lastTime = event.timeStamp;
    setDragX(dx);
  };

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    drag.current = null;
    if (!state || state.id !== event.pointerId || !state.horizontal) return;

    // 끌기를 마친 손가락이 날짜를 누른 것으로 처리되지 않게 합니다
    suppressClick.current = true;
    const width = viewportRef.current?.clientWidth ?? 1;
    const dx = event.clientX - state.startX;
    const far = Math.abs(dx) > width * SWIPE_DISTANCE;
    const fast = Math.abs(state.velocity) > SWIPE_VELOCITY;
    const direction = far || fast ? (dx < 0 ? 1 : -1) : 0;
    go(direction);
  };

  const handleClickCapture = (event: React.MouseEvent) => {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    event.stopPropagation();
    event.preventDefault();
  };

  // 트랙패드 가로 스크롤
  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    wheel.current += event.deltaX;
    if (Math.abs(wheel.current) >= WHEEL_STEP) {
      go(wheel.current > 0 ? 1 : -1);
      wheel.current = 0;
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'PageUp') {
      event.preventDefault();
      go(-1);
    } else if (event.key === 'PageDown') {
      event.preventDefault();
      go(1);
    }
  };

  // 가운데 장(이번 달)이 기본 위치. 끄는 만큼, 또는 넘어가는 방향으로 움직입니다.
  const base = settling === null ? -100 / 3 : -100 / 3 - (settling * 100) / 3;
  const trackStyle = {
    transform: `translateX(calc(${base}% + ${settling === null ? dragX : 0}px))`,
    transition: settling === null ? 'none' : 'transform 260ms ease-out',
  };

  const months = [-1, 0, 1].map((offset) => addMonths(cursor, offset));
  const monthLabel = `${cursor.getFullYear()}년 ${cursor.getMonth() + 1}월`;

  return (
    <div className="month" onKeyDown={handleKeyDown}>
      <div className="month__bar">
        <button type="button" className="month__nav" onClick={() => go(-1)} aria-label="이전 달">
          ‹
        </button>
        <h2 className="month__label title" aria-live="polite">
          {monthLabel}
        </h2>
        <button type="button" className="month__nav" onClick={() => go(1)} aria-label="다음 달">
          ›
        </button>
        <button
          type="button"
          className="button button--quiet month__today"
          onClick={() => {
            setCursor(firstOfMonth(new Date()));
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
        ref={viewportRef}
        className={`month__viewport${dragX !== 0 ? ' is-dragging' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onClickCapture={handleClickCapture}
        onWheel={handleWheel}
      >
        <div
          className="month__track"
          style={trackStyle}
          onTransitionEnd={(event) => {
            if (event.target === event.currentTarget && settling !== null) finish(settling);
          }}
        >
          {months.map((month, index) => (
            <MonthGrid
              key={toIso(month)}
              month={month}
              current={index === 1}
              byDate={byDate}
              today={today}
              selectedDate={selectedDate}
              onSelect={onSelect}
            />
          ))}
        </div>
      </div>
      <p className="month__hint meta">좌우로 밀어서 다른 달을 볼 수 있어요</p>
    </div>
  );
}

interface GridProps {
  month: Date;
  /** 지금 보이는 달인지. 옆 달은 미리보기라 누를 수 없고 화면 낭독기에도 숨깁니다 */
  current: boolean;
  byDate: Map<string, ScheduleItem[]>;
  today: string;
  selectedDate: string | null;
  onSelect: (isoDate: string | null) => void;
}

function MonthGrid({ month, current, byDate, today, selectedDate, onSelect }: GridProps) {
  // 그 달 1일이 들어 있는 주의 일요일부터 6주를 그립니다. 달마다 높이가 같아 넘길 때 출렁이지 않습니다.
  const cells = useMemo(() => {
    const start = new Date(month);
    start.setDate(1 - month.getDay());
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      return {
        iso: toIso(date),
        day: date.getDate(),
        inMonth: date.getMonth() === month.getMonth(),
        weekday: date.getDay(),
      };
    });
  }, [month]);

  return (
    <div
      className="month__grid"
      aria-hidden={current ? undefined : true}
      aria-label={current ? `${month.getFullYear()}년 ${month.getMonth() + 1}월` : undefined}
    >
      {cells.map((cell) => {
        const dayItems = byDate.get(cell.iso) ?? [];
        const openItems = dayItems.filter((item) => !item.task.done);
        const urgent = openItems.length > 0 && daysUntil(cell.iso) <= 3;
        const classes = [
          'month__cell',
          cell.inMonth ? '' : 'month__cell--outside',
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
            tabIndex={current ? undefined : -1}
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
