import { mkdir, copyFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { packager } from '@electron/packager';
import electronPackage from 'electron/package.json' with { type: 'json' };

const stage = 'build/windows-app';
await mkdir(stage, { recursive: true });
await copyFile('desktop/main.cjs', `${stage}/main.cjs`);
await copyFile('dist-offline/index.html', `${stage}/index.html`);
await writeFile(`${stage}/package.json`, JSON.stringify({ name: 'yinzhang-gongfang', version: '1.0.0', main: 'main.cjs', productName: '印章工坊' }));
await writeFile(`${stage}/使用说明.txt`, '印章工坊 Windows 离线版\n\n1. 将整个文件夹解压到电脑。\n2. 双击 YinzhangGongfang.exe。\n3. 导入 PDF 或图片，选择印章，在预览页点选位置；多页可开启骑缝章。\n4. 点击导出盖章文件，保存生成的 PDF。\n\n合同和印章都留在本机。此版本未做数字签名验证。\n', 'utf8');
const [output] = await packager({
  dir: stage,
  name: 'YinzhangGongfang',
  platform: 'win32',
  arch: 'x64',
  electronVersion: electronPackage.version,
  electronZipDir: process.env.ELECTRON_ZIP_DIR,
  out: 'release',
  overwrite: true,
  asar: true,
});
const archive = '印章工坊-Windows-x64.zip';
execFileSync('zip', ['-q', '-r', '-9', archive, output.split('/').at(-1)], { cwd: 'release' });
console.log(`Windows offline package: release/${archive}`);
