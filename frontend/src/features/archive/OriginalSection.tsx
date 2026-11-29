import { forwardRef, useEffect, useMemo, useState } from 'react';
import { removeOriginal, type SavedDocument } from '@/lib/archive';
import { SourcePane } from '@/features/result/SourcePane';
import type { SourceView } from '@/features/result/source';

interface Props {
  doc: SavedDocument;
  /** 밝게 보여줄 원문 구간 (할 일에서 "원본에서 보기"를 누른 경우) */
  activeId: string | null;
  onSelect: (passageId: string) => void;
}

/**
 * 보관한 원본.
 *
 * AI가 뽑은 기한과 할 일을 원본과 대조할 수 있게, 결과 화면과 같은 원본 칸을 씁니다.
 * 원본에는 개인정보가 그대로 있을 수 있어 풀이는 남기고 원본만 지우는 버튼을 둡니다.
 */
export const OriginalSection = forwardRef<HTMLElement, Props>(function OriginalSection(
  { doc, activeId, onSelect },
  ref,
) {
  const original = doc.original;

  // 저장해 둔 파일을 원본 칸이 쓰는 모양(File)으로 한 번만 바꿉니다
  const files = useMemo(
    () =>
      original?.kind === 'files'
        ? original.files.map((file) => new File([file.blob], file.name, { type: file.type }))
        : [],
    [original],
  );

  const source: SourceView | null = useMemo(() => {
    if (!original) return null;
    if (original.kind === 'text') return { kind: 'text', text: original.text };
    if (files.length > 0 && files.every((file) => file.type.startsWith('image/'))) {
      return { kind: 'images', files };
    }
    return { kind: 'transcript', fileName: files[0]?.name ?? null };
  }, [original, files]);

  // PDF처럼 원본 모양을 칸 안에 그릴 수 없는 파일은 따로 열 수 있게 합니다
  const [fileUrls, setFileUrls] = useState<{ name: string; url: string }[]>([]);
  useEffect(() => {
    const others = files.filter((file) => !file.type.startsWith('image/'));
    const created = others.map((file) => ({ name: file.name, url: URL.createObjectURL(file) }));
    setFileUrls(created);
    return () => created.forEach((item) => URL.revokeObjectURL(item.url));
  }, [files]);

  if (!original || !source) return null;

  const handleRemove = async () => {
    if (
      !window.confirm(
        '원본만 지울까요? 풀이와 일정은 그대로 남지만, 기한을 원본과 대조할 수 없게 돼요. 되돌릴 수 없어요.',
      )
    ) {
      return;
    }
    await removeOriginal(doc.id);
  };

  return (
    <section
      ref={ref}
      className="card archive-original"
      aria-labelledby="original-title"
      tabIndex={-1}
    >
      <div className="archive-detail__section-head">
        <h2 className="card__title" id="original-title">
          원본
        </h2>
        <button type="button" className="button button--quiet" onClick={handleRemove}>
          원본만 지우기
        </button>
      </div>
      <p className="meta">
        할 일에서 <strong>원본에서 보기</strong>를 누르면 근거가 있는 부분이 밝게 표시돼요.
      </p>
      <div className="archive-original__pane">
        <SourcePane
          source={source}
          passages={doc.sourcePassages ?? []}
          activeId={activeId}
          onSelect={onSelect}
        />
      </div>
      {fileUrls.length > 0 && (
        <ul className="archive-original__files">
          {fileUrls.map((item) => (
            <li key={item.url}>
              <a href={item.url} target="_blank" rel="noreferrer" download={item.name}>
                원본 파일 열기: {item.name}
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
});
