import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { isTextless, layoutLines, tableLineRatio, type TextPiece } from './pdfLayout';

/**
 * PDF를 서버에 보낼 모양으로 바꿉니다 (브라우저 안에서, PDF.js로).
 *
 * 서버는 "글" 아니면 "사진"만 받습니다. 그래서 PDF를 열어 보고 둘 중 맞는 쪽으로 바꿉니다.
 *
 * | PDF 종류 | 보내는 모양 | 이유 |
 * | --- | --- | --- |
 * | 글자가 들어 있는 PDF (한글·워드에서 저장) | 글 (표는 " | "로 칸 구분) | 원문 그대로라 숫자·날짜가 정확하고 AI 비용이 가장 쌈 |
 * | 표가 많은 PDF (10쪽 이하) | 쪽마다 사진 | 칸 합치기·여러 줄 칸처럼 글로는 깨지는 표 모양을 AI가 눈으로 봄 |
 * | 스캔한 PDF (글자가 그림) | 쪽마다 사진 | 꺼낼 글자가 없음 |
 *
 * PDF.js는 크기가 커서(약 1MB) PDF를 고를 때만 불러옵니다.
 */

/** 사진으로 보낼 수 있는 최대 쪽 수 (서버의 사진 장수 한도와 같음) */
export const MAX_PDF_IMAGE_PAGES = 10;
/** 사진으로 바꿀 때 긴 변 크기. 사진 올리기와 같은 기준입니다 */
const RENDER_LONG_EDGE = 2000;
const JPEG_QUALITY = 0.85;
/** 표가 많은 문서로 보는 기준: 칸이 나뉜 줄이 이만큼 이상이고 비율도 넘을 때 */
const TABLE_MIN_LINES = 5;
const TABLE_MIN_RATIO = 0.3;

export type PreparedPdf =
  | { kind: 'text'; text: string; pages: number; skippedPages: number }
  | { kind: 'images'; files: File[]; pages: number; reason: 'scanned' | 'tables' };

export class PdfError extends Error {}

async function openPdf(file: File): Promise<PDFDocumentProxy> {
  const [pdfjs, { default: workerUrl }] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const base = import.meta.env.BASE_URL;
  try {
    return await pdfjs.getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      // 한글 PDF 중에는 글꼴 정보(CMap)가 있어야 글자를 읽을 수 있는 것이 있습니다. 사이트에 같이 올려 둡니다.
      cMapUrl: `${base}pdfjs/cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${base}pdfjs/standard_fonts/`,
    }).promise;
  } catch (error) {
    if (error instanceof Error && error.name === 'PasswordException') {
      throw new PdfError('암호가 걸린 PDF는 열 수 없어요. 암호를 푼 PDF로 다시 맡겨 주세요.');
    }
    throw new PdfError('PDF를 열지 못했어요. 파일이 손상되지 않았는지 확인해 주세요.');
  }
}

async function pageLines(page: PDFPageProxy): Promise<string[]> {
  const content = await page.getTextContent();
  const pieces: TextPiece[] = [];
  for (const item of content.items) {
    if (!('str' in item)) continue;
    const [a, b, , , x, y] = item.transform as number[];
    pieces.push({ str: item.str, x, y, width: item.width, size: Math.hypot(a, b) || item.height });
  }
  return layoutLines(pieces);
}

async function renderPage(page: PDFPageProxy, name: string): Promise<File> {
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: RENDER_LONG_EDGE / Math.max(base.width, base.height) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const context = canvas.getContext('2d');
  if (!context) throw new PdfError('PDF를 그림으로 바꾸지 못했어요.');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport }).promise;
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (result) => (result ? resolve(result) : reject(new PdfError('PDF를 그림으로 바꾸지 못했어요.'))),
      'image/jpeg',
      JPEG_QUALITY,
    ),
  );
  return new File([blob], name, { type: 'image/jpeg' });
}

export async function preparePdf(file: File): Promise<PreparedPdf> {
  const pdf = await openPdf(file);
  try {
    const pageCount = pdf.numPages;
    const pages: PDFPageProxy[] = [];
    const lines: string[][] = [];
    for (let number = 1; number <= pageCount; number += 1) {
      const page = await pdf.getPage(number);
      pages.push(page);
      lines.push(await pageLines(page));
    }

    const textless = lines.filter(isTextless).length;
    const table = tableLineRatio(lines.flat());
    const tableHeavy = table.tableLines >= TABLE_MIN_LINES && table.ratio >= TABLE_MIN_RATIO;
    const fitsAsImages = pageCount <= MAX_PDF_IMAGE_PAGES;

    const asImages = async (reason: 'scanned' | 'tables'): Promise<PreparedPdf> => {
      const stem = file.name.replace(/\.pdf$/i, '');
      const files: File[] = [];
      for (const [index, page] of pages.entries()) {
        files.push(await renderPage(page, `${stem}-${index + 1}쪽.jpg`));
      }
      return { kind: 'images', files, pages: pageCount, reason };
    };

    if (textless > 0) {
      if (fitsAsImages) return await asImages('scanned');
      if (textless * 2 >= pageCount) {
        throw new PdfError(
          `스캔한 PDF는 ${MAX_PDF_IMAGE_PAGES}쪽까지 읽을 수 있어요. 필요한 쪽만 나눠서 맡겨 주세요.`,
        );
      }
      // 긴 문서에 스캔한 쪽이 조금 섞인 경우: 글자가 있는 쪽만 읽습니다.
    } else if (tableHeavy && fitsAsImages) {
      return await asImages('tables');
    }

    const text = lines
      .filter((pageLinesOf) => !isTextless(pageLinesOf))
      .map((pageLinesOf) => pageLinesOf.filter(Boolean).join('\n'))
      .join('\n\n');
    return { kind: 'text', text, pages: pageCount, skippedPages: textless };
  } finally {
    await pdf.loadingTask.destroy();
  }
}
