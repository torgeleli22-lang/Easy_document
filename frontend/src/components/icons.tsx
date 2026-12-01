/** 메뉴에 쓰는 작은 선 아이콘. 글자와 늘 함께 씁니다(아이콘만으로 뜻을 전하지 않음) */
const base = {
  width: 22,
  height: 22,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

export function PlusIcon() {
  return (
    <svg {...base}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/** 문서 점검: 돋보기가 있는 문서 */
export function ScanIcon() {
  return (
    <svg {...base}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4" />
      <path d="M14 3l5 5v3" />
      <path d="M14 3v5h5" />
      <circle cx="16.5" cy="16.5" r="3" />
      <path d="M18.8 18.8 21 21" />
    </svg>
  );
}

/** 보관함: 서류철 */
export function FolderIcon() {
  return (
    <svg {...base}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
      <path d="M3 10h18" />
    </svg>
  );
}

export function ShieldIcon() {
  return (
    <svg {...base} width={16} height={16}>
      <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3z" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  );
}
