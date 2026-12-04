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

function getLightThemeBlock() {
  const marker = '[data-theme="light"] {';
  const start = css.lastIndexOf(marker);
  assert.notEqual(start, -1, 'expected local visual light theme block');
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    if (css[i] === '}') depth -= 1;
    if (depth === 0) return css.slice(open + 1, i);
  }
  throw new Error('unterminated light theme block');
}

test('local visual light theme defines its own readable text tokens', () => {
  const block = getLightThemeBlock();
  for (const token of ['--text-primary', '--text-secondary', '--text-tertiary', '--text-muted']) {
    assert.match(block, new RegExp(`${token}\\s*:`), `missing ${token} in final light theme block`);
  }

  assert.doesNotMatch(block, /--text-muted:\s*var\(--text-tertiary\)/, 'muted text should be explicit in light mode');
  assert.match(block, /--glass-bg:\s*hsla\(0,\s*0%,\s*100%,\s*0\.9\)/, 'light cards should be bright enough for dark text');
  assert.match(block, /--chip-count-text:\s*hsl\(152,\s*70%,\s*20%\)/);
  assert.match(block, /--surface-glass-strong:\s*hsla\(0,\s*0%,\s*100%,\s*0\.94\)/);
});

test('light theme overrides dark-only surfaces and low contrast chips', () => {
  assert.match(css, /\[data-theme="light"\]\s+body\s*{[\s\S]*color-scheme:\s*light;/);
  assert.match(css, /\.category-fab\s*{[\s\S]*background:\s*var\(--modal-surface\)/);
  assert.match(css, /\.category-sheet\s*{[\s\S]*background:\s*var\(--modal-surface\)/);
  assert.match(css, /\.category-count\s*{[\s\S]*color:\s*var\(--chip-count-text\)/);
});
