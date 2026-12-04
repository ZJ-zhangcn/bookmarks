// 架构守卫测试：以下断言检查 CSS/DOM 结构与模块边界，属于无法用无 DOM 单元测试覆盖的约束。
// 可执行逻辑已改为行为测试；视觉与交互回归由 tests/e2e/ 的浏览器测试覆盖。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = relPath => fs.readFileSync(path.join(root, relPath), 'utf8');
const readBundledCss = file => read(file).replace(/@import\s+['"]([^'"]+)['"];/g, (_, relPath) => {
    const resolved = path.posix.join(path.posix.dirname(file), relPath.replace(/^\.\//, ''));
    return read(resolved);
});

test('todo quick add guards IME composition and duplicate submissions', () => {
    const source = read('frontend/modules/todo.js');

    assert.match(source, /e\.isComposing/);
    assert.match(source, /e\.repeat/);
    assert.match(source, /quickAddPending/);
    assert.match(source, /input\.disabled\s*=\s*true/);
    assert.match(source, /input\.disabled\s*=\s*false/);
});

test('todo collapse state persists and shows a summary instead of the list', () => {
    const todo = read('frontend/modules/todo.js');
    const render = read('frontend/modules/render.js');
    const state = read('frontend/modules/state.js');
    const palette = read('frontend/modules/command-palette.js');

    assert.match(todo, /TODOS_COLLAPSED_KEY\s*=\s*'todos:collapsed'/);
    assert.match(todo, /localStorage\.setItem\(TODOS_COLLAPSED_KEY/);
    assert.match(todo, /export function expandTodos/);
    assert.match(state, /setTodosCollapsed/);
    assert.match(render, /todosCollapsedSummary/);
    assert.match(render, /待办 \$\{pendingTodos\.length\} 项/);
    assert.match(palette, /expandTodos\(\); scrollToElement/);
});

test('todo layout keeps the empty state compact and rows aligned', () => {
    const css = readBundledCss('frontend/index.css');

    assert.match(css, /\.todo-card\s*\{[\s\S]*align-items:\s*center/);
    assert.match(css, /\.todo-card\s*\{[\s\S]*min-height:\s*40px/);
    assert.match(css, /\.todos-empty\s*\{[\s\S]*padding:\s*0\.5rem\s+0\.75rem/);
});
