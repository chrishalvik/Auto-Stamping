import { copyFile, readFile, writeFile } from 'node:fs/promises';

const sourceHtml = await readFile('dist-offline/index.html', 'utf8');
const license = await readFile('src/fonts/OFL.txt', 'utf8');
const html = sourceHtml.replace('</body>', `<script type="text/plain" id="bundled-font-license">${license}</script></body>`);
if (/<(?:script|link)[^>]+(?:src|href)=["'](?:https?:|\/)/i.test(html)) {
  throw new Error('Offline build contains an external script or stylesheet');
}
await writeFile('dist-offline/index.html', html);
await copyFile('dist-offline/index.html', 'dist-offline/印章工坊-离线版.html');
await copyFile('dist-offline/index.html', 'dist-offline/印章工坊-离线版-v9.html');
console.log('Standalone offline file: dist-offline/印章工坊-离线版.html');
