import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

/**
 * "문서 업로드" 등록 창을 여닫는 상태. 사이드바·위쪽 막대·빈 보관함 어디서든 같은 창을 엽니다.
 */
interface IntakeState {
  isOpen: boolean;
  open: () => void;
  close: () => void;
}

const IntakeContext = createContext<IntakeState | null>(null);

export function IntakeProvider({ children }: { children: ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  const open = useCallback(() => setOpen(true), []);
  const close = useCallback(() => setOpen(false), []);
  const value = useMemo(() => ({ isOpen, open, close }), [isOpen, open, close]);
  return <IntakeContext.Provider value={value}>{children}</IntakeContext.Provider>;
}

export function useIntake(): IntakeState {
  const context = useContext(IntakeContext);
  if (!context) throw new Error('useIntake는 IntakeProvider 안에서만 쓸 수 있습니다.');
  return context;
}
