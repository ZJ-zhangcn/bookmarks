// 架构守卫测试：以下断言检查 CSS/DOM 结构与模块边界，属于无法用无 DOM 单元测试覆盖的约束。
// 可执行逻辑已改为行为测试；视觉与交互回归由 tests/e2e/ 的浏览器测试覆盖。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function readBundledCss(entryPath) {
  const raw = fs.readFileSync(entryPath, 'utf8');
  return raw.replace(/@import\s+['"]([^'"]+)['"];/g, (_, relPath) => {
    const resolved = path.resolve(path.dirname(entryPath), relPath);
    return readBundledCss(resolved);
  });
}

const css = readBundledCss(path.join(__dirname, '../frontend/index.css'));
const settingsSource = fs.readFileSync(path.join(__dirname, '../frontend/modules/personalization.js'), 'utf8');

test('wallpaper luminance maps to adaptive foreground tone after dim overlay', () => {
  assert.match(settingsSource, /export function getWallpaperToneFromLuminance\(luminance, dimPercent = 30\)/);
  assert.match(settingsSource, /const perceived = Math\.max\(0, Math\.min\(1, value\)\) \* \(1 - dim\)/);
  assert.match(settingsSource, /return perceived >= 0\.48 \? 'light' : 'dark'/);
  assert.match(settingsSource, /return ''/);
});

test('wallpaper loader samples image luminance and writes data-wallpaper-tone', () => {
  assert.match(settingsSource, /const WALLPAPER_TONE_ATTR = 'data-wallpaper-tone'/);
  assert.match(settingsSource, /function detectWallpaperTone\(displayUrl, dimPercent, seq\)/);
  assert.match(settingsSource, /sampleImageLuminance\(img\)/);
  assert.match(settingsSource, /detectWallpaperTone\(displayUrl, dim, seq\)/);
  assert.match(settingsSource, /setWallpaperTone\('', NaN\)/);
});

test('wallpaper tone CSS drives adaptive semi-transparent surfaces while keeping modals opaque', () => {
  assert.match(css, /\[data-wallpaper-tone="light"\]\s*{[\s\S]*--adaptive-surface:\s*hsla\(222,\s*34%,\s*12%,\s*0\.28\)[\s\S]*--adaptive-surface-strong:\s*hsla\(222,\s*34%,\s*12%,\s*0\.42\)[\s\S]*--adaptive-border:\s*hsla\(210,\s*18%,\s*96%,\s*0\.18\)/);
  assert.match(css, /\[data-wallpaper-tone="dark"\]\s*{[\s\S]*--adaptive-surface:\s*hsla\(220,\s*13%,\s*10%,\s*0\.32\)[\s\S]*--adaptive-surface-strong:\s*hsla\(220,\s*13%,\s*10%,\s*0\.46\)[\s\S]*--adaptive-border:\s*hsla\(210,\s*18%,\s*96%,\s*0\.16\)/);
  assert.match(css, /\[data-theme="light"\]\[data-wallpaper-tone\]\s*{[\s\S]*--adaptive-surface:\s*hsla\(0,\s*0%,\s*100%,\s*0\.52\)[\s\S]*--adaptive-surface-strong:\s*hsla\(0,\s*0%,\s*100%,\s*0\.66\)[\s\S]*--adaptive-text:\s*hsl\(222,\s*34%,\s*12%\)/);
  assert.match(css, /\[data-theme="dark"\]\[data-wallpaper-tone\]\s*{[\s\S]*--adaptive-text:\s*hsl\(210,\s*18%,\s*96%\)/);
  assert.match(css, /\[data-wallpaper-tone\]\s*{[\s\S]*--surface-glass:\s*var\(--adaptive-surface\)[\s\S]*--surface-glass-border:\s*var\(--adaptive-border\)[\s\S]*--surface-blur:\s*none/);

  // 玻璃态主界面组件统一走 --surface-glass / --surface-text token
  assert.match(css, /\.web-search-input\s*{[\s\S]*color:\s*var\(--surface-text\)[\s\S]*background:\s*var\(--surface-glass\)/);
  assert.match(css, /\.bookmark-card\s*{[\s\S]*background:\s*var\(--surface-glass\)[\s\S]*color:\s*var\(--surface-text\)/);

  // 操作型浮层/弹窗走独立实底 --modal-* token，不跟随壁纸透明化
  for (const selector of [
    /\.modal\s*{[\s\S]*background:\s*var\(--modal-surface\)/,
    /\.category-fab\s*{[\s\S]*background:\s*var\(--modal-surface\)/,
    /\.category-sheet\s*{[\s\S]*background:\s*var\(--modal-surface\)/,
    /\.engine-dropdown\s*{[\s\S]*background:\s*var\(--modal-surface\)/,
    /\.search-suggestions\s*{[\s\S]*background:\s*var\(--modal-surface\)/,
    /\.confirm-dialog\s*{[\s\S]*background:\s*var\(--modal-surface\)/,
    /\.command-palette-panel\s*{[\s\S]*background:\s*var\(--modal-surface\)/
  ]) {
    assert.match(css, selector);
  }
});
