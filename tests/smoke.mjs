import { chromium } from 'playwright';
import { PDFDocument, PDFName, decodePDFRawStream } from 'pdf-lib';
import { readFile, mkdir } from 'node:fs/promises';

const pdf = await PDFDocument.create();
for (let i = 0; i < 3; i++) {
  const page = pdf.addPage([595, 842]);
  page.drawText(`Contract page ${i + 1}`, { x: 50, y: 780, size: 22 });
}
const inputPdf = await pdf.save();
const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true, offline: !!process.env.SMOKE_OFFLINE });
if (process.env.SMOKE_NO_TOHEX) {
  await context.addInitScript(() => { delete Uint8Array.prototype.toHex; });
}
const page = await context.newPage();
if (process.env.SMOKE_STANDALONE) {
  const html = await readFile('dist-offline/index.html');
  await context.route('http://offline.local/**', route => route.fulfill({ body: html, contentType: 'text/html' }));
}
const errors = [];
page.on('pageerror', error => errors.push(error.message));
if (process.env.SMOKE_OFFLINE) page.on('request', request => {
  if (/^https?:/.test(request.url()) && !request.url().startsWith('http://offline.local/')) errors.push(`Network request: ${request.url()}`);
});
await page.goto(process.env.SMOKE_STANDALONE ? 'http://offline.local/' : (process.env.SMOKE_URL ?? 'http://localhost:3000/'));
const officialMarkLoaded = await page.locator('.channels-mark').evaluate(image => image.complete && image.naturalWidth > 0 && image.src.startsWith('data:'));
if (!officialMarkLoaded) throw new Error('The official Channels mark was not bundled for offline use');
const roundedFontLoaded = await page.evaluate(async () => {
  await document.fonts.ready;
  return Array.from(document.fonts).some(font => font.family === 'Seal Studio Round' && font.status === 'loaded');
});
if (!roundedFontLoaded) throw new Error('Bundled rounded font did not load');
const stampData = await page.evaluate(() => {
  const c = document.createElement('canvas'); c.width = 240; c.height = 240;
  const x = c.getContext('2d');
  for (let y = 0; y < 240; y += 20) for (let col = 0; col < 240; col += 20) {
    x.fillStyle = (col / 20 + y / 20) % 2 ? '#eeeeee' : '#ffffff'; x.fillRect(col, y, 20, 20);
  }
  x.strokeStyle = '#bb2828'; x.lineWidth = 10; x.beginPath(); x.arc(120, 120, 70, 0, Math.PI * 2); x.stroke();
  x.fillStyle = '#bb2828'; x.font = 'bold 36px sans-serif'; x.fillText('TEST', 75, 131);
  return c.toDataURL('image/png').split(',')[1];
});
await page.locator('input[accept=".pdf,application/pdf,image/*"]').setInputFiles({ name: 'contract.pdf', mimeType: 'application/pdf', buffer: Buffer.from(inputPdf) });
await page.getByRole('dialog', { name: '确认文件和顺序' }).waitFor();
await page.getByRole('button', { name: '确认导入' }).click();
await page.getByText('3 页 · 点击更换文件').waitFor();
await page.locator('input[accept="image/*"]').setInputFiles({ name: 'stamp.png', mimeType: 'image/png', buffer: Buffer.from(stampData, 'base64') });
await page.getByText('已保存在本机').waitFor();
const transparentStamp = await page.locator('.stamp-thumb img').evaluate(img => {
  const canvas = document.createElement('canvas'); canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
  const context = canvas.getContext('2d'); context.drawImage(img, 0, 0);
  return { width: img.naturalWidth, cornerAlpha: context.getImageData(0, 0, 1, 1).data[3] };
});
if (transparentStamp.width >= 200 || transparentStamp.cornerAlpha !== 0) throw new Error('Light stamp background was not removed and cropped');
await page.locator('.background-control input').uncheck();
await page.waitForFunction(() => document.querySelector('.stamp-thumb img')?.naturalWidth === 240);
await page.locator('.background-control input').check();
await page.waitForFunction(() => document.querySelector('.stamp-thumb img')?.naturalWidth < 200);
const sizeControl = page.getByRole('slider', { name: '印章大小' });
await sizeControl.focus(); await sizeControl.press('End');
if (Number(await sizeControl.inputValue()) < 400) throw new Error('Stamp size upper limit is too low');
await page.locator('.paper').click({ position: { x: 250, y: 350 } });
await page.getByText('1 个普通章').waitFor();
const stampFraction = await page.locator('.placed-stamp').evaluate(element => element.getBoundingClientRect().width / document.querySelector('.paper').getBoundingClientRect().width);
if (stampFraction < 0.6) throw new Error('Large stamp setting did not enlarge the preview');
await sizeControl.focus(); await sizeControl.press('Home');
const movable = page.locator('.placed-stamp').first();
const beforeMove = await movable.boundingBox();
await page.mouse.move(beforeMove.x + beforeMove.width / 2, beforeMove.y + beforeMove.height / 2);
await page.mouse.down();
await page.mouse.move(beforeMove.x + beforeMove.width / 2 + 55, beforeMove.y + beforeMove.height / 2 + 35, { steps: 6 });
await page.mouse.up();
const afterMove = await movable.boundingBox();
if (afterMove.x - beforeMove.x < 20 || afterMove.y - beforeMove.y < 15) throw new Error('Ordinary stamp did not move by drag');
const paperWidth = await page.locator('.paper').evaluate(element => element.getBoundingClientRect().width);
await page.locator('.paper').click({ position: { x: paperWidth - 5, y: 250 } });
await sizeControl.focus(); await sizeControl.press('End');
const clipped = await page.locator('.placed-stamp').evaluateAll(elements => {
  const pageRect = document.querySelector('.paper').getBoundingClientRect();
  return elements.some(element => {
    const rect = element.getBoundingClientRect();
    return rect.left < pageRect.left - 1 || rect.right > pageRect.right + 1 || rect.top < pageRect.top - 1 || rect.bottom > pageRect.bottom + 1;
  });
});
if (clipped) throw new Error('Growing a stamp clipped it beyond the page');
await page.locator('.toggle-row input').check({ force: true });
await page.locator('.seam-preview').waitFor();
const checkLinkedSize = async () => {
  const ordinary = await page.locator('.placed-stamp').first().boundingBox();
  const slice = await page.locator('.seam-preview').boundingBox();
  if (Math.abs(ordinary.height - slice.height) > 2 || Math.abs(ordinary.width - slice.width * 3) > 2) {
    throw new Error('Ordinary and riding seals do not share the same size');
  }
};
await checkLinkedSize();
await sizeControl.focus(); await sizeControl.press('Home');
await checkLinkedSize();
await sizeControl.focus(); await sizeControl.press('End');
await checkLinkedSize();
const seamHandle = page.locator('.seam-drag-zone');
const seamPosition = async () => {
  const [handle, paper] = await Promise.all([seamHandle.boundingBox(), page.locator('.paper').boundingBox()]);
  return { x: (handle.x - paper.x) / paper.width, y: (handle.y - paper.y) / paper.height };
};
const seamPreviewBox = async () => {
  const [seal, paper] = await Promise.all([page.locator('.seam-preview').boundingBox(), page.locator('.paper').boundingBox()]);
  return { x: (seal.x - paper.x) / paper.width, y: 1 - (seal.y + seal.height - paper.y) / paper.height, width: seal.width / paper.width, height: seal.height / paper.height };
};
const seamStartPosition = await seamPosition();
const seamStart = await seamHandle.boundingBox();
const pageBox = await page.locator('.paper').boundingBox();
if (Math.abs(seamStart.x + seamStart.width - pageBox.x - pageBox.width) > 2) throw new Error('Riding seal default position is not on the right edge');
const handleBox = await seamHandle.boundingBox();
await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
await page.mouse.down();
await page.mouse.move(handleBox.x + handleBox.width / 2 - 65, handleBox.y + handleBox.height / 2 + 75, { steps: 6 });
await page.mouse.up();
const firstPagePosition = await seamHandle.boundingBox();
if (firstPagePosition.x > seamStart.x - 45 || firstPagePosition.y < seamStart.y + 50) throw new Error('Riding seal did not move freely on the first page');
const firstPageRelative = await seamPosition();
const firstPageSeal = await seamPreviewBox();
await page.getByRole('button', { name: '下一页' }).click();
const secondPageDefault = await seamHandle.boundingBox();
const secondPageDefaultRelative = await seamPosition();
if (Math.abs(secondPageDefaultRelative.x - seamStartPosition.x) > 0.01 || Math.abs(secondPageDefaultRelative.y - seamStartPosition.y) > 0.01) throw new Error('Moving the first page changed another page');
await page.mouse.move(secondPageDefault.x + secondPageDefault.width / 2, secondPageDefault.y + secondPageDefault.height / 2);
await page.mouse.down();
await page.mouse.move(secondPageDefault.x + secondPageDefault.width / 2 - 110, secondPageDefault.y + secondPageDefault.height / 2 - 70, { steps: 6 });
await page.mouse.up();
const secondPagePosition = await seamHandle.boundingBox();
if (secondPagePosition.x > secondPageDefault.x - 80 || secondPagePosition.y > secondPageDefault.y - 45) throw new Error('Second page riding seal did not move independently');
const secondPageSeal = await seamPreviewBox();
await page.getByRole('button', { name: '上一页' }).click();
const firstPageAgain = await seamPosition();
if (Math.abs(firstPageAgain.x - firstPageRelative.x) > 0.01 || Math.abs(firstPageAgain.y - firstPageRelative.y) > 0.01) throw new Error('First page riding seal position was lost');
await mkdir('/tmp/seal-check', { recursive: true });
await page.screenshot({ path: '/tmp/seal-check/desktop.png', fullPage: true });
const downloadPromise = page.waitForEvent('download');
await page.getByRole('button', { name: /导出盖章文件/ }).click();
const download = await downloadPromise;
const result = await readFile(await download.path());
const output = await PDFDocument.load(result);
if (output.getPageCount() !== 3) throw new Error('PDF page count changed');
for (const [index, p] of output.getPages().entries()) {
  const resources = p.node.Resources();
  const xobjects = resources?.lookup(PDFName.of('XObject'));
  if (!xobjects || xobjects.keys().length < (index === 0 ? 2 : 1)) throw new Error(`Missing seal on page ${index + 1}`);
  if (!xobjects.keys().some(key => xobjects.lookup(key).dict?.has(PDFName.of('SMask')))) throw new Error(`Transparent seal missing on page ${index + 1}`);
  if (index < 2) {
    const content = p.node.Contents().asArray().map(ref => new TextDecoder().decode(decodePDFRawStream(output.context.lookup(ref)).decode())).join('\n');
    const images = [...content.matchAll(/1 0 0 1 (-?[\d.]+) (-?[\d.]+) cm\s+1 0 0 1 0 0 cm\s+([\d.]+) 0 0 ([\d.]+) 0 0 cm\s+1 0 0 1 0 0 cm\s+\/Image/g)];
    const last = images.at(-1);
    if (!last) throw new Error(`No riding seal placement found on page ${index + 1}`);
    const expected = index === 0 ? firstPageSeal : secondPageSeal;
    const actual = last.slice(1, 5).map(Number);
    const target = [expected.x * p.getWidth(), expected.y * p.getHeight(), expected.width * p.getWidth(), expected.height * p.getHeight()];
    if (actual.some((value, part) => Math.abs(value - target[part]) > 2)) throw new Error(`Riding seal PDF position differs from preview on page ${index + 1}`);
  }
}
await page.reload();
await page.getByText('已保存在本机').waitFor();
if (await page.locator('.stamp-thumb img').evaluate(img => img.naturalWidth >= 200)) throw new Error('Saved stamp lost background removal');
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: '/tmp/seal-check/mobile.png', fullPage: true });
if (errors.length) throw new Error(errors.join('\n'));
console.log(`Smoke passed: ${output.getPageCount()} pages, saved seal persists, ${result.length} PDF bytes`);
await browser.close();
