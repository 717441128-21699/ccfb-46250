import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shotDir = path.join(root, 'test', 'shots');
fs.mkdirSync(shotDir, { recursive: true });

const server = spawn('npm', ['run', 'preview', '--', '--port', '4199', '--strictPort'], {
  cwd: root,
  shell: true,
  stdio: 'pipe',
});

const waitForPort = (ms = 15000) =>
  new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = async () => {
      try {
        const res = await fetch('http://127.0.0.1:4199/');
        if (res.ok) return resolve();
      } catch {
        /* retry */
      }
      if (Date.now() - t0 > ms) return reject(new Error('server timeout'));
      setTimeout(tick, 200);
    };
    tick();
  });

const errors = [];
try {
  await waitForPort();
  const browser = await chromium.launch({
    headless: true,
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console.error: ${m.text()} @ ${m.location().url}`);
  });

  await page.goto('http://127.0.0.1:4199/', { waitUntil: 'networkidle' });

  // 1) 编排页
  await page.waitForSelector('.arrange-screen');
  await page.fill('#bars', '4');
  await page.dispatchEvent('#bars', 'change');
  await page.fill('#bpm-start', '140');
  await page.dispatchEvent('#bpm-start', 'change');
  await page.fill('#bpm-end', '150');
  await page.dispatchEvent('#bpm-end', 'change');

  // 2) 预览竹竿（Pixi 画布）
  await page.click('#btn-preview');
  await page.waitForSelector('.preview-box canvas');
  await page.waitForTimeout(1800);
  await page.screenshot({ path: path.join(shotDir, '1-arrange-preview.png') });
  await page.click('#btn-stop');

  // 3) 开始跳舞
  await page.click('#btn-start');
  await page.waitForSelector('.game-screen');
  await page.waitForSelector('#game-canvas canvas');
  // 倒计时约 2.6s；开局后立刻拍一张（此时倒计时应已消失）
  await page.waitForTimeout(3100);
  await page.screenshot({ path: path.join(shotDir, '2a-game-early.png') });
  // 再跳几下，拍中段
  for (let i = 0; i < 3; i++) {
    await page.waitForTimeout(500);
    await page.keyboard.press('Space');
  }
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shotDir, '2b-game-mid.png') });
  // 剩余时间继续跳
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(450);
    await page.keyboard.press('Space');
  }
  await page.screenshot({ path: path.join(shotDir, '2-gameplay.png') });

  // 4) 等待回放页
  await page.waitForSelector('.replay-screen', { timeout: 20000 });
  await page.waitForSelector('.replay-box canvas');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(shotDir, '3-replay.png') });

  // 成绩单关键内容
  const rank = await page.locator('.rank-badge').textContent();
  const stats = await page.locator('.score-stats').innerText();
  const judgeRows = await page.locator('.judge-table tbody tr').count();
  console.log('RANK=', rank.trim());
  console.log('STATS=\n' + stats);
  console.log('JUDGE_ROWS=', judgeRows);

  // 回放拖动
  const seek = page.locator('#seek');
  const max = Number(await seek.getAttribute('max'));
  await seek.fill(String(Math.floor(max / 2)));
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(shotDir, '4-replay-seek.png') });

  // 再跳一次能回到跳舞页
  await page.click('#btn-retry');
  await page.waitForSelector('.game-screen');

  await browser.close();

  if (errors.length) {
    console.error('BROWSER ERRORS:\n' + errors.join('\n'));
    process.exit(2);
  }
  console.log('SMOKE OK, screenshots in', shotDir);
} catch (e) {
  console.error('SMOKE FAILED:', e);
  process.exit(1);
} finally {
  server.kill();
}
