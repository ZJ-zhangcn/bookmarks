const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

function setupBrowserGlobals(values = {}) {
    const storage = new Map(Object.entries(values));
    global.window = { location: { origin: 'https://bookmarks.example', protocol: 'https:' } };
    global.document = {
        querySelector: () => null,
        querySelectorAll: () => [],
        getElementById: () => null
    };
    global.localStorage = {
        getItem: key => storage.get(key) || '',
        setItem: (key, value) => storage.set(key, value),
        removeItem: key => storage.delete(key)
    };
}

test('bookmark AI hint shows the configured model instead of the server default', async () => {
    setupBrowserGlobals({ aiModel: 'gpt-6-luna', aiProvider: 'claude' });
    const dom = await import(pathToFileURL(path.resolve(__dirname, '../frontend/modules/dom.js')).href);
    const state = await import(pathToFileURL(path.resolve(__dirname, '../frontend/modules/state.js')).href);
    const aiUrl = pathToFileURL(path.resolve(__dirname, '../frontend/modules/ai.js')).href;
    const ai = await import(`${aiUrl}?configured-model-${Date.now()}`);
    const hint = { textContent: '' };
    Object.assign(dom.DOM, { bookmarkAiActions: { style: {} }, aiStatusHint: hint });
    state.setAiStatus({
        enabled: true,
        provider: 'openai',
        model: 'gpt-5.6-luna-high-fast',
        allowClientProvider: false
    });

    ai.updateAiUiVisibility();

    assert.equal(hint.textContent, 'OPENAI · gpt-6-luna');

    state.setAiStatus({
        enabled: true,
        provider: 'openai',
        model: 'gpt-5.6-luna-high-fast',
        allowClientProvider: true
    });
    ai.updateAiUiVisibility();

    assert.equal(hint.textContent, 'CLAUDE · gpt-6-luna');
});

test('AI generate timeout follows the server request budget with a client safety margin', async () => {
    setupBrowserGlobals();
    const aiUrl = pathToFileURL(path.resolve(__dirname, '../frontend/modules/ai.js')).href;
    const ai = await import(`${aiUrl}?generate-timeout-${Date.now()}`);

    assert.equal(ai.resolveAiGenerateTimeoutMs({ requestTimeoutMs: 35000 }), 40000);
    assert.equal(ai.resolveAiGenerateTimeoutMs({ requestTimeoutMs: 0 }), 60000);
    assert.equal(ai.resolveAiGenerateTimeoutMs({}), 60000);
});

test('AI generate timeout uses the browser-configured timeout when the server allows it', async () => {
    setupBrowserGlobals();
    const aiUrl = pathToFileURL(path.resolve(__dirname, '../frontend/modules/ai.js')).href;
    const ai = await import(`${aiUrl}?client-timeout-${Date.now()}`);

    assert.equal(
        ai.resolveAiGenerateTimeoutMs(
            { provider: 'openai', allowClientTimeout: true, requestTimeoutMs: 35000 },
            { timeoutMs: 45000 }
        ),
        55000
    );
    assert.equal(
        ai.resolveAiGenerateTimeoutMs(
            { provider: 'gemini', allowClientTimeout: true, requestTimeoutMs: 30000 },
            { timeoutMs: 45000 }
        ),
        50000
    );
    assert.equal(
        ai.resolveAiGenerateTimeoutMs(
            { provider: 'openai', allowClientProvider: true, allowClientTimeout: true, requestTimeoutMs: 35000 },
            { timeoutMs: 45000, provider: 'gemini' }
        ),
        50000
    );
    assert.equal(
        ai.resolveAiGenerateTimeoutMs(
            { provider: 'openai', allowClientTimeout: false, requestTimeoutMs: 35000 },
            { timeoutMs: 45000 }
        ),
        40000
    );
    assert.equal(
        ai.resolveAiGenerateTimeoutMs(
            { provider: 'openai', allowClientTimeout: true, requestTimeoutMs: 35000 },
            { timeoutMs: 0 }
        ),
        40000
    );
});

test('AI client settings read and clamp the browser timeout', async () => {
    const aiUrl = pathToFileURL(path.resolve(__dirname, '../frontend/modules/ai.js')).href;

    setupBrowserGlobals({ aiTimeoutMs: '45000', aiModel: 'gpt-6-luna' });
    const ai = await import(`${aiUrl}?client-timeout-read-${Date.now()}`);
    assert.equal(ai.getAiClientSettings().timeoutMs, 45000);
    assert.equal(ai.getAiClientSettings().model, 'gpt-6-luna');

    setupBrowserGlobals({ aiTimeoutMs: '99999999' });
    assert.equal(ai.getAiClientSettings().timeoutMs, 300000);

    setupBrowserGlobals({ aiTimeoutMs: 'not-a-number' });
    assert.equal(ai.getAiClientSettings().timeoutMs, 0);
});
