import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { AskPanel } from '@/features/result/AskPanel';
import type { AskContext } from '@/lib/analysisClient';
import {
  addConversationTurn,
  askPassagesOf,
  conversationKey,
  useConversation,
  type SavedDocument,
} from '@/lib/archive';

/** 아무것도 고르지 않고 보관함 전체에 물을 때 넣을 최대 문서 수 (최근에 본 순서) */
const MAX_DOCUMENTS = 30;
/** 함께 보낼 정리된 표 최대 수 (서버 한도와 같음) */
const MAX_TABLES = 8;

interface Props {
  /** 고른 문서. 비었으면 보관함 전체(최근에 본 순서로 최대 30개)에서 찾습니다 */
  selected: SavedDocument[];
  all: SavedDocument[];
}

/**
 * 고른 문서들에 질문하기 (보관함).
 *
 * "학교에 이런 지침이 있었나?"처럼 여러 문서에 걸쳐 물으면, 고른 문서들의 원문에서 찾아 원문 그대로 보여줍니다.
 * 같은 문서 묶음을 다시 고르면 지난 대화가 이어집니다.
 */
export function MultiAsk({ selected, all }: Props) {
  const navigate = useNavigate();
  const docs = useMemo(
    () =>
      (selected.length > 0 ? selected : [...all].sort((a, b) => b.viewedAt.localeCompare(a.viewedAt)))
        .filter((doc) => doc.passages.length > 0)
        .slice(0, MAX_DOCUMENTS),
    [selected, all],
  );
  const selectedIds = useMemo(() => selected.map((doc) => doc.id), [selected]);
  const conversation = useConversation(conversationKey(selectedIds));

  // 문서마다 d1, d2 … 를 붙여 구간 id를 "d2-p5"처럼 만듭니다. 답의 근거가 어느 문서인지 알 수 있게.
  const context: AskContext = useMemo(
    () => ({
      docType: '',
      documents: docs.map((doc, index) => ({ id: `d${index + 1}`, title: doc.title })),
      passages: docs.flatMap((doc, index) =>
        askPassagesOf(doc).map((passage) => ({ ...passage, id: `d${index + 1}-${passage.id}` })),
      ),
      tables: docs
        .flatMap((doc) => (doc.tables ?? []).map((table) => ({ ...table, title: `[${doc.title}] ${table.title}` })))
        .slice(0, MAX_TABLES),
      suggestions: [],
    }),
    [docs],
  );

  const openSource = (passageId: string) => {
    const [docKey, askId] = passageId.split('-');
    const doc = docs[Number(docKey.slice(1)) - 1];
    if (doc) navigate(`/archive/${doc.id}?p=${askId}`);
  };

  if (docs.length === 0) return null;

  return (
    <section className="card multi-ask" aria-labelledby="multi-ask-title">
      <h2 className="card__title" id="multi-ask-title">
        {selected.length > 0 ? `고른 문서 ${selected.length}건에 질문하기` : '보관함 전체에 질문하기'}
      </h2>
      <p className="meta">
        {selected.length > 0
          ? docs.map((doc) => doc.title).join(' · ')
          : `문서를 고르지 않으면 최근에 본 문서 ${docs.length}건에서 찾아요. 위 "질문할 문서 고르기"에서 문서나 폴더를 골라 범위를 좁힐 수 있어요.`}
      </p>
      <AskPanel
        context={context}
        turns={conversation?.turns ?? []}
        onAnswered={(turn) => void addConversationTurn(selectedIds, turn)}
        onSelect={openSource}
      />
    </section>
  );
}
