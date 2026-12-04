import { PDFDocument } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerSource from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?raw';

// Keep the PDF renderer inside the bundle so file:// works without a server.
pdfjs.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));

export type PageInfo = { width: number; height: number; imageUrl?: string; imageBytes?: Uint8Array; mime?: string };
export type SourceDoc = { name: string; kind: 'pdf' | 'images'; bytes?: ArrayBuffer; pdf?: pdfjs.PDFDocumentProxy; pages: PageInfo[] };
export type Placement = { page: number; x: number; y: number };
export type SeamPosition = { x: number; y: number };

const readImage = (file: File): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
  const image = new Image();
  const url = URL.createObjectURL(file);
  image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
  image.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`无法读取图片：${file.name}`)); };
  image.src = url;
});

export async function loadDocument(files: File[]): Promise<SourceDoc> {
  if (files.length === 0) throw new Error('请选择 PDF 或图片');
  if (files.length === 1 && (files[0].type === 'application/pdf' || files[0].name.toLowerCase().endsWith('.pdf'))) {
    const bytes = await files[0].arrayBuffer();
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
    const pages: PageInfo[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const viewport = (await pdf.getPage(i)).getViewport({ scale: 1 });
      pages.push({ width: viewport.width, height: viewport.height });
    }
    return { name: files[0].name, kind: 'pdf', bytes, pdf, pages };
  }
  if (files.some(file => !file.type.startsWith('image/'))) throw new Error('请只选一个 PDF，或一次选择多张图片');
  const pages: PageInfo[] = [];
  for (const file of files) {
    const image = await readImage(file);
    const scale = Math.min(595 / image.naturalWidth, 842 / image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext('2d')!.drawImage(image, 0, 0);
    const pngBlob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('图片转换失败')), 'image/png'));
    pages.push({ width: image.naturalWidth * scale, height: image.naturalHeight * scale, imageUrl: URL.createObjectURL(pngBlob), imageBytes: new Uint8Array(await pngBlob.arrayBuffer()), mime: 'image/png' });
  }
  return { name: files.length === 1 ? files[0].name : `${files[0].name.replace(/\.[^.]+$/, '')}等${files.length}张图片`, kind: 'images', pages };
}

export async function renderPage(doc: SourceDoc, index: number, canvas: HTMLCanvasElement): Promise<void> {
  if (doc.kind === 'images') {
    const img = new Image();
    img.src = doc.pages[index].imageUrl!;
    await img.decode();
    const scale = Math.min(2, 1100 / img.naturalWidth);
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return;
  }
  const page = await doc.pdf!.getPage(index + 1);
  const viewport = page.getViewport({ scale: Math.min(2, 1100 / page.getViewport({ scale: 1 }).width) });
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise;
}

async function imageToPngBytes(blob: Blob, removeLightBackground: boolean): Promise<Uint8Array> {
  const img = new Image();
  const url = URL.createObjectURL(blob);
  try {
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(img, 0, 0);
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    const pixels = image.data;
    let left = canvas.width, top = canvas.height, right = -1, bottom = -1;
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const offset = (y * canvas.width + x) * 4;
        const r = pixels[offset], g = pixels[offset + 1], b = pixels[offset + 2];
        const min = Math.min(r, g, b), max = Math.max(r, g, b);
        // White, light gray and the two light squares of a checkerboard are background.
        if (removeLightBackground && min >= 175 && max - min <= 35) pixels[offset + 3] = 0;
        if (pixels[offset + 3] > 8) {
          left = Math.min(left, x); top = Math.min(top, y);
          right = Math.max(right, x); bottom = Math.max(bottom, y);
        }
      }
    }
    if (right < left) throw new Error('印章图片没有可见内容');
    context.putImageData(image, 0, 0);
    const margin = Math.max(2, Math.round(Math.max(right - left, bottom - top) * 0.02));
    left = Math.max(0, left - margin); top = Math.max(0, top - margin);
    right = Math.min(canvas.width - 1, right + margin); bottom = Math.min(canvas.height - 1, bottom + margin);
    const cropped = document.createElement('canvas');
    cropped.width = right - left + 1; cropped.height = bottom - top + 1;
    cropped.getContext('2d')!.drawImage(canvas, left, top, cropped.width, cropped.height, 0, 0, cropped.width, cropped.height);
    const png = await new Promise<Blob>((resolve, reject) => cropped.toBlob(result => result ? resolve(result) : reject(new Error('印章转换失败')), 'image/png'));
    return new Uint8Array(await png.arrayBuffer());
  } finally { URL.revokeObjectURL(url); }
}

export async function stampAsPng(blob: Blob, removeLightBackground = true): Promise<{ bytes: Uint8Array; width: number; height: number; url: string }> {
  const bytes = await imageToPngBytes(blob, removeLightBackground);
  const image = new Image();
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/png' }));
  image.src = url;
  await image.decode();
  return { bytes, width: image.naturalWidth, height: image.naturalHeight, url };
}

export function stampWidthForPage(size: number, pageWidth: number, pageHeight: number, stampRatio: number): number {
  return Math.min(size, pageWidth * 0.9, pageHeight * 0.9 / stampRatio);
}

export function clampStampCenter(x: number, y: number, pageWidth: number, pageHeight: number, stampWidth: number, stampHeight: number): { x: number; y: number } {
  const halfX = stampWidth / pageWidth / 2;
  const halfY = stampHeight / pageHeight / 2;
  return { x: Math.max(halfX, Math.min(1 - halfX, x)), y: Math.max(halfY, Math.min(1 - halfY, y)) };
}

export function getSeamMetrics(pageWidth: number, pageHeight: number, stampSize: number, stampRatio: number, pageCount: number, position?: SeamPosition) {
  const totalWidth = stampWidthForPage(stampSize, pageWidth, pageHeight, stampRatio);
  const height = totalWidth * stampRatio;
  const sliceWidth = totalWidth / pageCount;
  const halfX = sliceWidth / pageWidth / 2;
  const halfY = height / pageHeight / 2;
  return {
    sliceWidth,
    height,
    centerX: Math.max(halfX, Math.min(1 - halfX, position?.x ?? 1 - halfX)),
    centerY: Math.max(halfY, Math.min(1 - halfY, position?.y ?? 0.5)),
  };
}

export function createSeamSlices(stampUrl: string, count: number): Promise<string[]> {
  return new Promise(async (resolve, reject) => {
    try {
      const image = new Image();
      image.src = stampUrl;
      await image.decode();
      const slices: string[] = [];
      for (let i = 0; i < count; i++) {
        const start = Math.round(i * image.naturalWidth / count);
        const end = Math.round((i + 1) * image.naturalWidth / count);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, end - start);
        canvas.height = image.naturalHeight;
        canvas.getContext('2d')!.drawImage(image, start, 0, end - start, image.naturalHeight, 0, 0, canvas.width, canvas.height);
        slices.push(canvas.toDataURL('image/png'));
      }
      resolve(slices);
    } catch (error) { reject(error); }
  });
}

export async function exportStamped(doc: SourceDoc, stampBytes: Uint8Array, stampWidthPx: number, stampHeightPx: number, placements: Placement[], stampSize: number, seam: boolean, seamSlices: string[], seamPositions: Record<number, SeamPosition>): Promise<Uint8Array> {
  const pdf = doc.kind === 'pdf' ? await PDFDocument.load(doc.bytes!) : await PDFDocument.create();
  if (doc.kind === 'images') {
    for (const page of doc.pages) {
      const embedded = await pdf.embedPng(page.imageBytes!);
      pdf.addPage([page.width, page.height]).drawImage(embedded, { x: 0, y: 0, width: page.width, height: page.height });
    }
  }
  const stamp = await pdf.embedPng(stampBytes);
  const ratio = stampHeightPx / stampWidthPx;
  const pages = pdf.getPages();
  for (let index = 0; index < pages.length; index++) {
    const page = pages[index];
    const { width, height } = page.getSize();
    for (const placement of placements.filter(p => p.page === index)) {
      const w = stampWidthForPage(stampSize, width, height, ratio);
      const h = w * ratio;
      const center = clampStampCenter(placement.x, placement.y, width, height, w, h);
      page.drawImage(stamp, { x: center.x * width - w / 2, y: height - center.y * height - h / 2, width: w, height: h });
    }
    if (seam && pages.length > 1) {
      const sliceUrl = seamSlices[index];
      const sliceBytes = new Uint8Array(await (await fetch(sliceUrl)).arrayBuffer());
      const slice = await pdf.embedPng(sliceBytes);
      const metrics = getSeamMetrics(width, height, stampSize, ratio, pages.length, seamPositions[index]);
      page.drawImage(slice, { x: metrics.centerX * width - metrics.sliceWidth / 2, y: height - metrics.centerY * height - metrics.height / 2, width: metrics.sliceWidth, height: metrics.height });
    }
  }
  return pdf.save();
}
