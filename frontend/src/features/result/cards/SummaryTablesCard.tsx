import type { SummaryTable } from '@shared/schemas/result';
import './summary.css';

interface Props {
  tables: SummaryTable[];
  onSelect?: (passageId: string) => void;
}

/**
 * 표로 정리. 문서의 표는 칸이 합쳐져 있거나 개편 전후가 따로 있어 읽기 어려워서,
 * AI가 합쳐진 칸을 풀고 짝을 이루는 표를 비교표로 묶어 다시 짠 것을 보여줍니다.
 * 좁은 화면에서는 표만 옆으로 밀어 볼 수 있습니다.
 */
export function SummaryTablesCard({ tables, onSelect }: Props) {
  return (
    <div className="summary-tables">
      {tables.map((table, index) => (
        <figure key={index} className="summary-table">
          <figcaption className="summary-table__head">
            <strong>{table.title}</strong>
            {table.passage_id && onSelect && (
              <button
                type="button"
                className="key-points__link"
                onClick={() => onSelect(table.passage_id!)}
              >
                원문 보기
              </button>
            )}
          </figcaption>
          <div className="summary-table__scroll" tabIndex={0} aria-label={`${table.title} 표`}>
            <table>
              <thead>
                <tr>
                  {table.columns.map((column, columnIndex) => (
                    <th key={columnIndex} scope="col">
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((cell, cellIndex) =>
                      cellIndex === 0 ? (
                        <th key={cellIndex} scope="row">
                          {cell}
                        </th>
                      ) : (
                        <td key={cellIndex}>{cell}</td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {table.note && <p className="note">{table.note}</p>}
        </figure>
      ))}
    </div>
  );
}
