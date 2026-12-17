// Render the production React components with an isolated, English-only demo library.
// Run from apps/desktop with Playwright Core and Chrome installed (see docs-assets.yml).
import { createServer } from 'vite';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
const { chromium } = createRequire(join(process.env.RUNNER_TEMP, 'preview', 'index.js'))('playwright-core');
const names = ['Ember','Dawn','Glacier','Fjord','Solstice','Ochre','Tide','Twilight','Canyon','Coral','Lagoon','Valley','Violet','Spruce','Dusk','Terra','Frost','Ridge','Forest','Indigo','Summit','Oasis','Amber','Peaks','Luna'];
const folder = '/Studio/Icon Studies';
const files = names.map((n,i) => folder + '/' + String(i + 1).padStart(2, '0') + ' ' + n + '.png');
const icon = readFileSync('build/icon.svg', 'utf8');
const server = await createServer({
  plugins: [{
    name: 'readme-demo',
    enforce: 'pre',
    transform(code, id) {
      if (!id.endsWith('/src/main.tsx')) return;
      return 'import "./readme-demo.js";\n' + code;
    },
    resolveId(id) { if (id === './readme-demo.js') return '\0readme-demo.js'; },
    load(id) {
      if (id !== '\0readme-demo.js') return;
      return [
        "import { mockWindows, mockIPC, mockConvertFileSrc } from '@tauri-apps/api/mocks';",
        'const files = ' + JSON.stringify(files) + ';',
        'const folder = ' + JSON.stringify(folder) + ';',
        '(' + demo.toString() + ')(files, folder, mockWindows, mockIPC, mockConvertFileSrc);',
      ].join('\n');
    },
  }],
});
function demo(files, folder, mockWindows, mockIPC, mockConvertFileSrc) {
  const prefix = 'image-prompt-manager:';
  localStorage.setItem(prefix + 'locale', 'en');
  localStorage.setItem(prefix + 'ratings', JSON.stringify({ [files[0]]: 5 }));
  localStorage.setItem(prefix + 'directories', JSON.stringify({
    directoryList: [folder, '/Studio/Illustrations', '/Studio/Landscapes', '/Studio/Storyboards', '/Studio/Exports'], currentDir: folder,
  }));
  mockWindows('main');
  mockConvertFileSrc('windows');
  mockIPC((cmd, args) => {
    if (cmd === 'add_directory') return args.dir;
    if (cmd === 'list_images') return files;
    if (cmd === 'read_metadata') return {
      revision: 'sample', tags: { ImageWidth: 1024, ImageHeight: 1024, FileSize: '63 KiB' },
      fields: { ImageAssetMetadata: {
        asset_name: 'Ember', asset_type: 'image',
        generation_prompt: 'A white speech bubble framing two warm mountain peaks and a bright orange sun.',
        setting_description: 'A rounded tile fades from tangerine to raspberry. The speech bubble frames a low ridge on the left and a taller peak on the right.',
        consistency_constraints: ['Keep the tail on the lower left.', 'Leave clear space around the sun.'],
      } },
    };
  }, { shouldMockEvents: true });
}
function chunk(key, value) {
  const body = Buffer.from('iTXt' + key + '\0\0\0\0\0' + value);
  const length = Buffer.alloc(4), checksum = Buffer.alloc(4);
  length.writeUInt32BE(body.length - 4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}
await server.listen();
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1180, height: 836 }, deviceScaleFactor: 1.5 });
  page.on('pageerror', e => console.error(e.message));
  const hues = [0,28,192,160,320,12,214,244,350,336,172,73,267,134,232,8,201,306,112,225,256,150,32,342,207];
  await page.route('http://ipm.localhost/**', async route => {
    const index = files.indexOf(new URL(route.request().url()).searchParams.get('path'));
    if (index <= 0) return route.fulfill({ contentType: 'image/png', body: readFileSync('build/icon.png') });
    const hue = hues[index];
    const body = icon.replace(/<metadata>.*?<\/metadata>/s, '').replace(/#[0-9a-f]{6}/gi, color => {
      const tone = { '#ff8a00': [20,64], '#f20c11': [-6,47], '#e80065': [-36,29], '#ff5700': [4,55], '#df2b0a': [-22,33], '#ff8100': [23,59] }[color];
      return 'hsl(' + (hue + tone[0] + 360) % 360 + ', 78%, ' + tone[1] + '%)';
    });
    await route.fulfill({ contentType: 'image/svg+xml', body });
  });
  await page.goto(server.resolvedUrls.local[0]);
  await page.getByText('01 Ember.png', { exact: true }).click({ timeout: 20000 });
  await page.getByText('ComfyUI Timeline', { exact: true }).waitFor({ timeout: 8000 });
  await page.getByText('Folders', { exact: true }).waitFor();
  await page.mouse.move(110, 600);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(image => image.decode()));
    if (document.querySelectorAll('main img').length < 20 || /[一-龥]/.test(document.body.innerText)) throw Error('Check gallery or locale');
  });
  const png = await page.screenshot({ animations: 'disabled' });
  const record = { schema_version: 1, asset_name: 'Image Prompt Manager English UI', asset_type: 'image',
    generation_prompt: null, generation_prompt_status: 'unavailable', generation_mode: 'unknown',
    generation_prompt_source: 'Screenshot of the React UI with demo data. No image generation prompt.',
    reference_images: [{filename: 'icon.svg', role: 'Demo thumbnails'}],
    setting_description: '英文版图片提示词管理界面截图。左栏为文件夹，中间显示多色图标缩略图，右侧面板显示星级、文件名、生成提示词、画面描述及保存按钮。' };
  writeFileSync('../../docs/screenshot.png', Buffer.concat([png.subarray(0,-12), chunk('ImageAssetMetadata', JSON.stringify(record)), chunk('Description',record.setting_description), png.subarray(-12)]));
} finally {
  await browser.close();
  await server.close();
}
