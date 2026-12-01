import { Link, NavLink } from 'react-router-dom';
import { useArchive } from '@/lib/archive';
import { useAnalysis } from '@/state/AnalysisContext';
import { useIntake } from '@/state/IntakeContext';
import { FolderIcon, PlusIcon, ScanIcon, ShieldIcon } from './icons';
import './siteHeader.css';

/**
 * 사이트 메뉴.
 *
 * 넓은 화면: 왼쪽 사이드바(이름, "+ 문서 업로드", 메뉴와 개수, 저장 원칙).
 * 좁은 화면: 위쪽 막대(이름, + 버튼)와 아래쪽 탭(엄지로 닿는 자리).
 * "문서 업로드"는 화면을 옮기지 않고 등록 창을 엽니다.
 * 메뉴는 늘 아이콘과 글자를 함께 쓰고, 고른 메뉴는 색뿐 아니라 막대·굵기로도 구분합니다.
 */

export function SiteHeader() {
  const documents = useArchive();
  const count = documents?.length ?? 0;
  const { open } = useIntake();
  // 방금 점검한 결과가 있을 때만 그 화면으로 가는 메뉴를 보여줍니다
  const { result } = useAnalysis();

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

        <button type="button" className="button button--primary button--block sidebar__cta" onClick={open}>
          <PlusIcon />
          문서 업로드
        </button>

        <nav>
          <ul className="sidebar__menu">
            <li>
              <NavLink to="/archive" className={linkClass('sidebar__link')}>
                <FolderIcon />
                <span className="sidebar__label">보관함</span>
                {count > 0 && <span className="sidebar__count">{count}</span>}
              </NavLink>
            </li>
            {result && (
              <li>
                <NavLink to="/result" className={linkClass('sidebar__link')}>
                  <ScanIcon />
                  <span className="sidebar__label">방금 점검한 결과</span>
                </NavLink>
              </li>
            )}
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
        <button type="button" className="mobilebar__add" aria-label="문서 업로드" onClick={open}>
          <PlusIcon />
        </button>
      </header>

      <nav className="tabbar" aria-label="주 메뉴">
        <NavLink to="/archive" className={linkClass('tabbar__link')}>
          <span className="tabbar__icon">
            <FolderIcon />
            {count > 0 && <span className="tabbar__count">{count}</span>}
          </span>
          보관함
        </NavLink>
        <button type="button" className="tabbar__link" onClick={open}>
          <span className="tabbar__icon">
            <PlusIcon />
          </span>
          문서 업로드
        </button>
        {result && (
          <NavLink to="/result" className={linkClass('tabbar__link')}>
            <span className="tabbar__icon">
              <ScanIcon />
            </span>
            방금 결과
          </NavLink>
        )}
      </nav>
    </>
  );
}
