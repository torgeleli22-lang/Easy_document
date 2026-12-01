import { Link, NavLink } from 'react-router-dom';
import { useArchive } from '@/lib/archive';
import { FolderIcon, PlusIcon, ScanIcon, ShieldIcon } from './icons';
import './siteHeader.css';

/**
 * 사이트 메뉴.
 *
 * 넓은 화면: 왼쪽 사이드바(이름, "+ 문서 맡기", 메뉴와 개수, 저장 원칙).
 * 좁은 화면: 위쪽 막대(이름, + 버튼)와 아래쪽 탭(엄지로 닿는 자리).
 * 메뉴는 늘 아이콘과 글자를 함께 쓰고, 고른 메뉴는 색뿐 아니라 막대·굵기로도 구분합니다.
 */
const MENU = [
  { to: '/', label: '점검하기', icon: <ScanIcon />, end: true },
  { to: '/archive', label: '보관함', icon: <FolderIcon />, end: false },
] as const;

export function SiteHeader() {
  const documents = useArchive();
  const count = documents?.length ?? 0;

  const linkClass = (base: string) => ({ isActive }: { isActive: boolean }) =>
    `${base}${isActive ? ` ${base}--active` : ''}`;

  return (
    <>
      <aside className="sidebar" aria-label="주 메뉴">
        <Link to="/" className="brand">
          <span className="brand__mark" aria-hidden="true">
            쉬
          </span>
          <span className="brand__name">
            <span className="brand__title">쉬운말</span>
            <span className="brand__tagline">문서 풀이 · 질문 · 회신</span>
          </span>
        </Link>

        <Link to="/" className="button button--primary button--block sidebar__cta">
          <PlusIcon />
          문서 맡기
        </Link>

        <nav>
          <ul className="sidebar__menu">
            {MENU.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} end={item.end} className={linkClass('sidebar__link')}>
                  {item.icon}
                  <span className="sidebar__label">{item.label}</span>
                  {item.to === '/archive' && count > 0 && <span className="sidebar__count">{count}</span>}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>

        <p className="sidebar__note">
          <ShieldIcon />
          문서는 서버에 저장하지 않아요. 보관함은 이 기기에만 있어요.
        </p>
      </aside>

      <header className="mobilebar">
        <Link to="/" className="brand">
          <span className="brand__mark" aria-hidden="true">
            쉬
          </span>
          <span className="brand__title">쉬운말</span>
        </Link>
        <Link to="/" className="mobilebar__add" aria-label="문서 맡기">
          <PlusIcon />
        </Link>
      </header>

      <nav className="tabbar" aria-label="주 메뉴">
        {MENU.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end} className={linkClass('tabbar__link')}>
            <span className="tabbar__icon">
              {item.icon}
              {item.to === '/archive' && count > 0 && <span className="tabbar__count">{count}</span>}
            </span>
            {item.label}
          </NavLink>
        ))}
      </nav>
    </>
  );
}
