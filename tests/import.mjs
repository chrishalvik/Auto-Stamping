import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';

const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext({ offline: true });
const html = await readFile('dist-offline/index.html');
await context.route('http://offline.local/**', route => route.fulfill({ body: html, contentType: 'text/html' }));
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('request', request => { if (/^https?:/.test(request.url()) && !request.url().startsWith('http://offline.local/')) errors.push(request.url()); });
await page.goto('http://offline.local/');

await page.evaluate(() => {
  const canvas = document.createElement('canvas'); canvas.width = 100; canvas.height = 100;
  const context = canvas.getContext('2d'); context.fillStyle = 'red'; context.fillRect(0, 0, 100, 100);
  const bytes = Uint8Array.from(atob(canvas.toDataURL().split(',')[1]), char => char.charCodeAt(0));
  const data = new DataTransfer(); data.items.add(new File([bytes], 'red.png', { type: 'image/png' }));
  window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
});
await page.getByRole('dialog', { name: '确认文件和顺序' }).waitFor();
await page.evaluate(() => {
  const data = new DataTransfer();
  for (const [name, color] of [['green.png', 'green'], ['blue.png', 'blue']]) {
    const canvas = document.createElement('canvas'); canvas.width = 100; canvas.height = 100;
    const context = canvas.getContext('2d'); context.fillStyle = color; context.fillRect(0, 0, 100, 100);
    const bytes = Uint8Array.from(atob(canvas.toDataURL().split(',')[1]), char => char.charCodeAt(0));
    data.items.add(new File([bytes], name, { type: 'image/png' }));
  }
  window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
});
await page.getByText('已选择 3 个文件').waitFor();
await page.getByRole('button', { name: '删除 green.png' }).click();
await page.getByText('已选择 2 个文件').waitFor();
await page.locator('.file-row').filter({ hasText: 'blue.png' }).dragTo(page.locator('.file-row').filter({ hasText: 'red.png' }));
const names = await page.locator('.file-info strong').allTextContents();
if (names.join(',') !== 'blue.png,red.png') throw new Error(`Wrong draft order: ${names}`);
await page.getByRole('button', { name: '确认导入' }).click();
await page.getByText('2 页 · 点击更换文件').waitFor();
await page.waitForFunction(() => document.querySelector('.pdf-canvas')?.width > 0);
const firstColor = await page.locator('.pdf-canvas').evaluate(canvas => [...canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data]);
await page.getByRole('button', { name: '下一页' }).click();
await page.waitForFunction(() => document.querySelector('.pdf-canvas')?.width > 0);
await page.waitForTimeout(100);
const secondColor = await page.locator('.pdf-canvas').evaluate(canvas => [...canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data]);
if (firstColor[2] < 150 || secondColor[0] < 150) throw new Error(`Wrong page colors: ${firstColor} / ${secondColor}`);
if (errors.length) throw new Error(errors.join('\n'));
const mobileContext = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, offline: true });
await mobileContext.route('http://offline.local/**', route => route.fulfill({ body: html, contentType: 'text/html' }));
const mobilePage = await mobileContext.newPage();
mobilePage.on('pageerror', error => errors.push(error.message));
await mobilePage.goto('http://offline.local/');
const mobileImage = await mobilePage.evaluate(() => {
  const canvas = document.createElement('canvas'); canvas.width = 20; canvas.height = 20;
  canvas.getContext('2d').fillRect(0, 0, 20, 20);
  return canvas.toDataURL('image/png').split(',')[1];
});
await mobilePage.locator('input[accept=".pdf,application/pdf,image/*"]').setInputFiles({ name: 'Screenshot_2026-12-03-20-33-28-745_com.phoenix.read.jpg', mimeType: 'image/png', buffer: Buffer.from(mobileImage, 'base64') });
await mobilePage.getByRole('dialog', { name: '确认文件和顺序' }).waitFor();
for (const [width, height] of [[320, 568], [360, 640], [393, 852], [444, 900]]) {
  await mobilePage.setViewportSize({ width, height });
  const [dialog, confirm] = await Promise.all([mobilePage.getByRole('dialog').boundingBox(), mobilePage.getByRole('button', { name: '确认导入' }).boundingBox()]);
  if (!dialog || dialog.x < 0 || dialog.x + dialog.width > width || !confirm || confirm.x < 0 || confirm.x + confirm.width > width || confirm.y < 0 || confirm.y + confirm.height > height) {
    throw new Error(`Mobile import confirmation is outside ${width}x${height} viewport: ${JSON.stringify({ dialog, confirm })}`);
  }
}
await mobilePage.getByRole('button', { name: '确认导入' }).click();
await mobilePage.getByText('1 页 · 点击更换文件').waitFor();
if (errors.length) throw new Error(errors.join('\n'));
console.log('Import passed: paste, drop, delete, drag reorder, page order and mobile confirmation');
await mobileContext.close();
await browser.close();
