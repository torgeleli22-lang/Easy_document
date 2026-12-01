import { useEffect } from "react";
import {
  HashRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { AnalysisProvider } from "@/state/AnalysisContext";
import { IntakeProvider } from "@/state/IntakeContext";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { TrialBanner } from "@/components/TrialBanner";
import { IntakeModal } from "@/features/intake/IntakeModal";
import { AnalysisPage } from "@/features/analysis/AnalysisPage";
import { ResultPage } from "@/features/result/ResultPage";
import { ArchiveOverview, Workspace } from "@/features/archive/ArchivePage";
import { ArchiveDetailPage } from "@/features/archive/ArchiveDetailPage";

/**
 * GitHub Pages는 정적 파일만 서빙해서 /result 같은 주소로 바로 들어오면 404가 납니다.
 * HashRouter를 쓰면 별도 설정 없이 동작합니다. 분석 상태는 메모리에만 있고,
 * 보관함은 이 기기 안(IndexedDB)에만 있어서 주소를 공유해도 남에게는 보이지 않습니다.
 */
/** 화면을 옮기면 맨 위부터 보이게 합니다. 휴대폰에서 결과가 중간부터 보이던 문제를 막습니다 */
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

export function App() {
  return (
    <AnalysisProvider>
      <IntakeProvider>
        <HashRouter>
          <ScrollToTop />
          <div className="app">
            <SiteHeader />
            <div className="app__column">
              <TrialBanner />
              <main className="app__main">
                <Routes>
                  {/* 첫 화면은 보관함 업무 화면입니다. 문서는 "+ 문서 업로드" 등록 창으로 맡깁니다 */}
                  <Route
                    path="/"
                    element={<Navigate to="/archive" replace />}
                  />
                  <Route path="/analysis" element={<AnalysisPage />} />
                  <Route path="/result" element={<ResultPage />} />
                  <Route path="/archive" element={<Workspace />}>
                    <Route index element={<ArchiveOverview />} />
                    <Route path=":id" element={<ArchiveDetailPage />} />
                  </Route>
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </main>
              <SiteFooter />
            </div>
          </div>
          <IntakeModal />
        </HashRouter>
      </IntakeProvider>
    </AnalysisProvider>
  );
}
