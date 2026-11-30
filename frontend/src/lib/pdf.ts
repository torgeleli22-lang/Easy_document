import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { isTextless, layoutLines, type TextPiece } from './pdfLayout';

/**
 * PDF를 서버에 보낼 모양으로 바꿉니다 (브라우저 안에서, PDF.js로).
 *
 * 서버는 "글" 아니면 "사진"만 받습니다. 그래서 PDF를 열어 보고 둘 중 맞는 쪽으로 바꿉니다.
 *
 * | PDF | 보내는 모양 | 이유 |
 * | --- | --- | --- |
 * | 10쪽 이하 (대부분의 공문·안내문) | 쪽마다 그림 | 합쳐진 칸이 있는 표, 결재란, 스캔본처럼 글자만 꺼내면 깨지는 모양을 AI가 눈으로 봄. 원본 칸에 위치 표시도 됨 |
 * | 10쪽 넘음, 글자가 있음 | 글 (표는 " | "로 칸 구분) | 그림으로는 장수 한도를 넘음. 글자 조각의 위치로 줄·칸을 맞춰 보냄 |
 * | 10쪽 넘음, 스캔본 | 받지 않음 | 나눠서 맡기도록 안내 |
 *
 * 처음에는 글자가 있는 PDF를 모두 글로 보냈습니다. 그런데 실제 공문(학자금 지원구간 개편 안내)에서
 * 여러 칸에 걸친 금액·구간이 글로 바꾸면서 흩어져 AI가 표를 제대로 해석하지 못해, 10쪽 이하는 그림으로 바꿨습니다.
 *
 * PDF.js는 크기가 커서(약 1MB) PDF를 고를 때만 불러옵니다.
 */

/** 사진으로 보낼 수 있는 최대 쪽 수 (서버의 사진 장수 한도와 같음) */
export const MAX_PDF_IMAGE_PAGES = 10;
/** AI에게 보낼 그림의 긴 변 크기. 사진 올리기와 같은 기준입니다 */
const RENDER_LONG_EDGE = 2000;
/** 결과 화면 원본 칸에 보여줄 그림의 긴 변 크기 */
const PREVIEW_LONG_EDGE = 1600;
/** 원본 칸에 그릴 최대 쪽 수. 너무 긴 문서는 앞부분만 보여줍니다 */
export const MAX_PREVIEW_PAGES = 30;
const JPEG_QUALITY = 0.85;

export type PreparedPdf =
  | { kind: 'text'; text: string; pages: number; skippedPages: number }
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

    if (pageCount <= MAX_PDF_IMAGE_PAGES) {
      const files: File[] = [];
      for (let index = 0; index < pageCount; index += 1) {
        files.push(await renderPage(await pdf.getPage(index + 1), pageFileName(file, index)));
      }
      return { kind: 'images', files, pages: pageCount };
    }

    const lines: string[][] = [];
    for (let number = 1; number <= pageCount; number += 1) {
      lines.push(await pageLines(await pdf.getPage(number)));
    }
    const textless = lines.filter(isTextless).length;
    if (textless * 2 >= pageCount) {
      throw new PdfError(`스캔한 PDF는 ${MAX_PDF_IMAGE_PAGES}쪽까지 읽을 수 있어요. 필요한 쪽만 나눠서 맡겨 주세요.`);
    }
    // 긴 문서에 스캔한 쪽이 조금 섞인 경우: 글자가 있는 쪽만 읽습니다.
    const text = lines
      .filter((page) => !isTextless(page))
      .map((page) => page.filter(Boolean).join('\n'))
      .join('\n\n');
    return { kind: 'text', text, pages: pageCount, skippedPages: textless };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/** 결과 화면·보관함의 원본 칸에 보여줄 쪽 그림. 쪽 순서가 AI가 받은 그림 순서와 같아 위치 표시가 맞습니다 */
export async function renderPdfPages(file: File): Promise<{ files: File[]; pages: number }> {
  const pdf = await openPdf(file);
  try {
    const count = Math.min(pdf.numPages, MAX_PREVIEW_PAGES);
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
