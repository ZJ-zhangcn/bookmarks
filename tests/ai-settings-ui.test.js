const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function createClassList() {
    const values = new Set();
    return {
        add(...tokens) { tokens.forEach(token => values.add(token)); },
        remove(...tokens) { tokens.forEach(token => values.delete(token)); },
        toggle(token, force) {
            const next = force === undefined ? !values.has(token) : Boolean(force);
            if (next) values.add(token);
            else values.delete(token);
            return next;
        },
        contains(token) { return values.has(token); }
    };
}

function createSelect() {
    return {
        _value: '',
        options: [],
        appendChild(child) { this.options.push(child); },
        get value() { return this._value; },
        set value(next) { this._value = String(next ?? ''); },
        get innerHTML() { return ''; },
        set innerHTML(next) { if (next === '') this.options = []; }
    };
}

function setupBrowserGlobals(storage = new Map()) {
    global.window = { location: { origin: 'https://bookmarks.example', protocol: 'https:' } };
    global.document = {
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: tag => ({ tagName: String(tag).toUpperCase(), value: '', textContent: '' })
    };
    global.localStorage = {
        getItem: key => storage.get(key) || '',
        setItem: (key, value) => storage.set(key, String(value)),
        removeItem: key => storage.delete(key)
    };
    return storage;
}

function makeJsonResponse(body, status = 200) {
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: new Headers({ 'content-type': 'application/json' }),
        async text() {
            return JSON.stringify(body);
        }
    };
}

const originalFetch = global.fetch;

test.afterEach(() => {
    global.fetch = originalFetch;
});

async function loadModules() {
    const dom = await import(pathToFileURL(path.resolve(__dirname, '../frontend/modules/dom.js')).href);
    const state = await import(pathToFileURL(path.resolve(__dirname, '../frontend/modules/state.js')).href);
    const aiUrl = pathToFileURL(path.resolve(__dirname, '../frontend/modules/ai.js')).href;
    const ai = await import(aiUrl);
    return { dom, state, ai };
}

function setupDom(dom) {
    const fields = {
        aiApiBaseUrl: { value: '' },
        aiProvider: { value: '' },
        aiApiKey: { value: '' },
        aiModel: createSelect(),
        aiModelHint: { textContent: '', classList: createClassList() },
        aiRefreshModelsBtn: { disabled: false },
        aiTimeoutMs: { value: '', disabled: false },
        aiTimeoutHint: { textContent: '' },
        aiSettingsServerHint: { textContent: '' },
        bookmarkAiActions: null,
        aiStatusHint: null
    };
    Object.assign(dom.DOM, fields);
    return fields;
}

function baseStatus(overrides = {}) {
    return {
        enabled: true,
        provider: 'openai',
        model: 'gpt-6-luna',
        timeoutMs: 30000,
        requestTimeoutMs: 35000,
        allowClientProvider: true,
        allowClientBaseUrl: false,
        allowClientKey: false,
        allowClientTimeout: true,
        hasServerKey: true,
        ...overrides
    };
}

test('refreshAiModelOptions loads provider models and sends only allowed client overrides', async () => {
    setupBrowserGlobals(new Map([
        ['aiModel', 'gpt-6-luna'],
        ['aiProvider', 'openai'],
        ['aiTimeoutMs', '45000'],
        ['aiApiBaseUrl', 'https://gateway.example/v1'],
        ['aiApiKey', 'client-key']
    ]));
    const { dom, state, ai } = await loadModules();
    const fields = setupDom(dom);
    state.setAiStatus(baseStatus());
    ai.loadAiClientSettingsToUi();

    assert.equal(fields.aiTimeoutMs.value, '45');
    assert.equal(fields.aiModel.value, 'gpt-6-luna');

    let captured = null;
    global.fetch = async (url, options) => {
        captured = { url, options };
        return makeJsonResponse({
            success: true,
            data: {
                provider: 'openai',
                defaultModel: 'gpt-6-luna',
                models: [
                    { id: 'beam-1.0', label: 'beam-1.0' },
                    { id: 'gpt-6-luna', label: 'gpt-6-luna' }
                ]
            }
        });
    };

    const models = await ai.refreshAiModelOptions();

    assert.ok(captured);
    assert.equal(captured.url, 'https://bookmarks.example/api/ai?action=models');
    assert.equal(captured.options.method, 'POST');
    assert.deepEqual(JSON.parse(captured.options.body), { provider: 'openai', timeoutMs: 45000 });
    assert.deepEqual(models.map(model => model.id), ['beam-1.0', 'gpt-6-luna']);
    assert.deepEqual(fields.aiModel.options.map(option => option.value), ['', 'beam-1.0', 'gpt-6-luna']);
    assert.equal(fields.aiModel.value, 'gpt-6-luna');
    assert.match(fields.aiModelHint.textContent, /已从 OPENAI 获取 2 个模型/);
    assert.equal(fields.aiRefreshModelsBtn.disabled, false);

    ai.updateAiSettingsServerHint();
    assert.match(fields.aiSettingsServerHint.textContent, /默认超时 30s（总预算 35s）/);
    assert.match(fields.aiSettingsServerHint.textContent, /允许前端覆盖超时/);
    assert.equal(fields.aiTimeoutMs.disabled, false);
    assert.match(fields.aiTimeoutHint.textContent, /留空则使用服务器默认值（30s）/);
});

test('refreshAiModelOptions forwards all allowed overrides including key, base URL and timeout', async () => {
    setupBrowserGlobals(new Map([
        ['aiModel', 'gpt-6-luna'],
        ['aiProvider', 'openai'],
        ['aiTimeoutMs', '45000'],
        ['aiApiBaseUrl', 'https://gateway.example/v1'],
        ['aiApiKey', 'client-key']
    ]));
    const { dom, state, ai } = await loadModules();
    setupDom(dom);
    state.setAiStatus(baseStatus({
        allowClientBaseUrl: true,
        allowClientKey: true,
        allowClientTimeout: true
    }));
    ai.loadAiClientSettingsToUi();

    let capturedBody = null;
    global.fetch = async (_url, options) => {
        capturedBody = JSON.parse(options.body);
        return makeJsonResponse({
            success: true,
            data: { provider: 'openai', models: [{ id: 'gpt-6-luna', label: 'gpt-6-luna' }] }
        });
    };

    await ai.refreshAiModelOptions();

    assert.deepEqual(capturedBody, {
        provider: 'openai',
        apiBaseUrl: 'https://gateway.example/v1',
        apiKey: 'client-key',
        timeoutMs: 45000
    });
});

test('refreshAiModelOptions keeps the saved model visible when listing fails', async () => {
    setupBrowserGlobals(new Map([
        ['aiModel', 'gpt-6-luna'],
        ['aiProvider', 'openai']
    ]));
    const { dom, state, ai } = await loadModules();
    const fields = setupDom(dom);
    state.setAiStatus(baseStatus());
    ai.loadAiClientSettingsToUi();

    global.fetch = async () => makeJsonResponse({
        success: false,
        error: 'OpenAI 网关错误（HTTP 401）：invalid key'
    }, 502);

    const models = await ai.refreshAiModelOptions({ silent: true });

    assert.deepEqual(models, []);
    assert.equal(fields.aiModel.value, 'gpt-6-luna');
    assert.deepEqual(fields.aiModel.options.map(option => option.value), ['', 'gpt-6-luna']);
    assert.match(fields.aiModelHint.textContent, /获取模型列表失败：OpenAI 网关错误（HTTP 401）：invalid key/);
    assert.equal(fields.aiModelHint.classList.contains('ai-hint-error'), true);
    assert.equal(fields.aiRefreshModelsBtn.disabled, false);
});

test('saveAiClientSettingsFromUi persists timeout in milliseconds and validates it', async () => {
    const storage = setupBrowserGlobals(new Map());
    const { dom, state, ai } = await loadModules();
    const fields = setupDom(dom);
    state.setAiStatus(baseStatus());
    ai.loadAiClientSettingsToUi();

    fields.aiProvider.value = 'openai';
    fields.aiApiBaseUrl.value = '';
    fields.aiApiKey.value = '';
    ai.renderAiModelOptions(['beam-1.0', 'gpt-6-luna'], 'gpt-6-luna');
    fields.aiTimeoutMs.value = '45';
    global.fetch = async () => makeJsonResponse({
        success: true,
        data: { provider: 'openai', models: [{ id: 'gpt-6-luna', label: 'gpt-6-luna' }] }
    });

    ai.saveAiClientSettingsFromUi();
    await new Promise(resolve => setTimeout(resolve, 0));

    assert.equal(storage.get('aiTimeoutMs'), '45000');
    assert.equal(storage.get('aiModel'), 'gpt-6-luna');
    assert.equal(storage.get('aiProvider'), 'openai');

    fields.aiTimeoutMs.value = '301';
    ai.saveAiClientSettingsFromUi();
    assert.equal(storage.get('aiTimeoutMs'), '45000');

    fields.aiTimeoutMs.value = '0';
    ai.saveAiClientSettingsFromUi();
    assert.equal(storage.get('aiTimeoutMs'), '45000');

    state.setAiStatus(baseStatus({ allowClientTimeout: false }));
    fields.aiTimeoutMs.value = '60';
    ai.saveAiClientSettingsFromUi();
    assert.equal(storage.get('aiTimeoutMs'), '45000');

    ai.updateAiSettingsServerHint();
    assert.equal(fields.aiTimeoutMs.disabled, true);
    assert.match(fields.aiTimeoutHint.textContent, /AI_ALLOW_CLIENT_TIMEOUT/);
    assert.match(fields.aiSettingsServerHint.textContent, /不允许前端覆盖超时/);
});

test('clearAiClientSettings removes the browser timeout and restores the server default option', async () => {
    const storage = setupBrowserGlobals(new Map([
        ['aiModel', 'gpt-6-luna'],
        ['aiProvider', 'openai'],
        ['aiTimeoutMs', '45000']
    ]));
    const { dom, state, ai } = await loadModules();
    const fields = setupDom(dom);
    state.setAiStatus(baseStatus());
    ai.loadAiClientSettingsToUi();
    global.fetch = async () => makeJsonResponse({
        success: true,
        data: { provider: 'openai', models: [{ id: 'gpt-6-luna', label: 'gpt-6-luna' }] }
    });

    ai.clearAiClientSettings();
    await new Promise(resolve => setTimeout(resolve, 0));

    assert.equal(storage.has('aiTimeoutMs'), false);
    assert.equal(storage.has('aiModel'), false);
    assert.equal(storage.has('aiProvider'), false);
    assert.equal(fields.aiTimeoutMs.value, '');
    assert.equal(fields.aiModel.value, '');
    const defaultOption = fields.aiModel.options.find(option => option.value === '');
    assert.ok(defaultOption);
    assert.match(defaultOption.textContent, /跟随服务器默认（gpt-6-luna）/);
});
