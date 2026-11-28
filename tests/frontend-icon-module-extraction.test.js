const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..');
const read = relPath => fs.readFileSync(path.join(root, relPath), 'utf8');

globalThis.window = { location: { origin: 'http://localhost' } };
globalThis.document = { addEventListener() {} };

const displayUrl = pathToFileURL(path.resolve(__dirname, '../frontend/modules/icon-display.js')).href;

async function loadDisplay(testName) {
    return import(`${displayUrl}?${testName}-${Date.now()}`);
}

test('frontend favicon module delegates API normalization to icon-client', () => {
    const favicon = read('frontend/modules/favicon.js');
    const iconClient = read('frontend/modules/icon-client.js');

    assert.match(iconClient, /export async function discoverIcons/);
    assert.match(iconClient, /export function normalizeIconCandidates/);
    assert.match(favicon, /from '\.\/icon-client\.js'/);
    assert.doesNotMatch(favicon, /\$\{state\.API_BASE\}\/api\/favicon/);
});

test('frontend icon picker owns candidate rendering and render.js stays compatible', () => {
    const picker = read('frontend/modules/icon-picker.js');
    const render = read('frontend/modules/render.js');

    assert.match(picker, /export function renderIconSelection/);
    assert.match(picker, /export function renderLocalIconSelection/);
    assert.match(picker, /export function getSelectedIconUrl/);
    assert.match(picker, /function getVisibleIconOptions/);
    assert.match(picker, /iconPolicy\.getIconSource/);
    assert.match(render, /from '\.\/icon-picker\.js'/);
    assert.doesNotMatch(render, /function renderIconPreviewImage/);
});

test('icon display converts stored icon data into safe display URLs', async () => {
    const { toIconDisplayUrl, iconHorseLetterFallbackHtml } = await loadDisplay('icon-url');

    assert.equal(toIconDisplayUrl('data:image/png;base64,AAAA', 'base64'), 'data:image/png;base64,AAAA');
    assert.equal(toIconDisplayUrl('https://example.com/icon.png', 'url'), 'https://example.com/icon.png');
    assert.equal(toIconDisplayUrl('javascript:alert(1)', 'url'), '');
    assert.match(iconHorseLetterFallbackHtml('https://icon.horse/icon/GitHub.com'), /G/);
    assert.match(iconHorseLetterFallbackHtml(''), /A/);
});

