import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import {
  isTablePage,
  isTextless,
  layoutLines,
  layoutParagraphs,
  type Line,
  type LocatedParagraph,
  type TextPiece,
} from './pdfLayout';

/**
 * PDF를 서버에 보낼 모양으로 바꿉니다 (브라우저 안에서, PDF.js로).
 *
 * | PDF | 보내는 모양 |
 * | --- | --- |
 * | 글자가 있는 PDF | **PDF 글자(원문) + 표가 있는 쪽만 그림(참고용)**. AI는 옮겨 적지 않고 풀이만 씀 |
 * | 스캔한 PDF (10쪽 이하) | 쪽마다 그림. AI가 옮겨 적음 |
 * | 스캔한 PDF (10쪽 넘음) | 받지 않고 나눠 맡기도록 안내 |
 *
 * 왜 글자 + 그림인가 (2026-11-30, 쪽마다 그림으로만 보내던 방식에서 바꿈)
 * - 그림만 보내면 AI가 모든 글을 옮겨 적어야 해서 출력(입력보다 5배 비쌈)과 시간이 쪽마다 늘고,
 *   10쪽이면 응답 제한 시간(180초)을 넘길 수 있습니다. 옮겨 적다 숫자를 잘못 읽을 수도 있습니다.
 * - 글자만 보내면 여러 칸에 걸친 표(예: 1~3구간에 걸친 600)가 흩어져 AI가 표를 잘못 해석합니다.
 * - 그래서 원문은 정확한 PDF 글자로, 표 모양은 그 쪽 그림으로 보여줍니다. 늘어나는 것은 싼 입력(표 쪽당 약 1,600토큰)뿐입니다.
 *
 * PDF.js는 크기가 커서(약 1MB) PDF를 고를 때만 불러옵니다.
 */

/** 그림으로 보낼 수 있는 최대 쪽 수 (서버의 사진 장수 한도와 같음) */
export const MAX_PDF_IMAGE_PAGES = 10;
/** AI에게 보낼 그림의 긴 변 크기. Claude는 이보다 큰 그림을 줄여서 읽으므로 더 크게 보내도 이득이 없습니다 */
const RENDER_LONG_EDGE = 1568;
/** 결과 화면 원본 칸에 보여줄 그림의 긴 변 크기 */
const PREVIEW_LONG_EDGE = 1600;
/** 원본 칸에 그릴 최대 쪽 수. 너무 긴 문서는 앞부분만 보여줍니다 */
export const MAX_PREVIEW_PAGES = 30;
const JPEG_QUALITY = 0.85;

export type PreparedPdf =
  | {
      kind: 'text';
      /** 문단마다 빈 줄로 나눈 PDF 글 */
      text: string;
      pages: number;
      /** 글자가 없어 건너뛴 쪽 수 */
      skippedPages: number;
      /** 표가 있는 쪽의 그림 (참고용) */
      figures: File[];
      /** figures 각각이 몇 쪽인지 (1부터) */
      figurePages: number[];
      /** 문단별 위치. 결과가 오면 원문 구간에 붙여 원본 칸에 위치를 표시합니다 */
      paragraphs: LocatedParagraph[];
    }
  | { kind: 'images'; files: File[]; pages: number };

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

async function pageLayout(page: PDFPageProxy): Promise<{ lines: Line[]; height: number }> {
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const pieces: TextPiece[] = [];
  for (const item of content.items) {
    if (!('str' in item)) continue;
    const [a, b, , , x, y] = item.transform as number[];
    // PDF 좌표(아래가 0)를 화면 좌표(위가 0)로 바꿉니다. 회전된 쪽도 맞춰 줍니다.
    const [left, baseline] = viewport.convertToViewportPoint(x, y);
    pieces.push({ str: item.str, x: left, baseline, width: item.width, size: Math.hypot(a, b) || item.height });
  }
  return { lines: layoutLines(pieces), height: viewport.height };
}

async function renderPage(page: PDFPageProxy, name: string, longEdge = RENDER_LONG_EDGE): Promise<File> {
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: longEdge / Math.max(base.width, base.height) });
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

function pageFileName(file: File, index: number): string {
  return `${file.name.replace(/\.pdf$/i, '')}-${index + 1}쪽.jpg`;
}

export async function preparePdf(file: File): Promise<PreparedPdf> {
  const pdf = await openPdf(file);
  try {
    const pageCount = pdf.numPages;
    const layouts: { lines: Line[]; height: number }[] = [];
    for (let number = 1; number <= pageCount; number += 1) {
      layouts.push(await pageLayout(await pdf.getPage(number)));
    }

    const textless = layouts.filter((layout) => isTextless(layout.lines)).length;
    if (textless > 0) {
      // 스캔한 쪽이 있으면 꺼낼 글자가 없으므로 그림을 보고 옮겨 적게 합니다.
      if (pageCount <= MAX_PDF_IMAGE_PAGES) {
        const files: File[] = [];
        for (let index = 0; index < pageCount; index += 1) {
          files.push(await renderPage(await pdf.getPage(index + 1), pageFileName(file, index)));
        }
        return { kind: 'images', files, pages: pageCount };
      }
      if (textless * 2 >= pageCount) {
        throw new PdfError(`스캔한 PDF는 ${MAX_PDF_IMAGE_PAGES}쪽까지 읽을 수 있어요. 필요한 쪽만 나눠서 맡겨 주세요.`);
      }
      // 긴 문서에 스캔한 쪽이 조금 섞인 경우: 글자가 있는 쪽만 읽습니다.
    }

    const paragraphs: LocatedParagraph[] = [];
    const figures: File[] = [];
    const figurePages: number[] = [];
    for (const [index, layout] of layouts.entries()) {
      if (isTextless(layout.lines)) continue;
      for (const paragraph of layoutParagraphs(layout.lines, layout.height)) {
        paragraphs.push({ ...paragraph, page: index });
      }
      if (isTablePage(layout.lines) && figures.length < MAX_PDF_IMAGE_PAGES) {
        figures.push(await renderPage(await pdf.getPage(index + 1), pageFileName(file, index)));
        figurePages.push(index + 1);
      }
    }

    return {
      kind: 'text',
      text: paragraphs.map((paragraph) => paragraph.text).join('\n\n'),
      pages: pageCount,
      skippedPages: textless,
      figures,
      figurePages,
      paragraphs,
    };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/** 결과 화면·보관함의 원본 칸에 보여줄 쪽 그림. 쪽 순서가 AI가 받은 그림 순서와 같아 위치 표시가 맞습니다 */
export async function renderPdfPages(
  file: File,
  maxPages = MAX_PREVIEW_PAGES,
): Promise<{ files: File[]; pages: number }> {
  const pdf = await openPdf(file);
  try {
    const count = Math.min(pdf.numPages, maxPages);
    const files: File[] = [];
    for (let index = 0; index < count; index += 1) {
      files.push(await renderPage(await pdf.getPage(index + 1), pageFileName(file, index), PREVIEW_LONG_EDGE));
    }
    return { files, pages: pdf.numPages };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/** PDF 파일인지 (형식 정보가 비어 있는 경우를 위해 이름도 봅니다) */
export function isPdfFile(file: { type: string; name: string }): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}
