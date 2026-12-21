const test = require('node:test');
const assert = require('node:assert/strict');

const aiService = require('../shared/services/ai');
const { registerAiRoutes } = require('../backend/ai');
const { openaiListModels } = require('../shared/services/ai/providers/openai');

const originalFetch = global.fetch;
const envKeys = [
    'AI_ENABLED',
    'AI_PROVIDER',
    'AI_MODEL',
    'AI_BASE_URL',
    'AI_TIMEOUT_MS',
    'AI_CLIENT_OVERRIDES',
    'AI_ALLOW_CLIENT_PROVIDER',
    'AI_ALLOW_CLIENT_BASE_URL',
    'AI_ALLOW_CLIENT_KEY',
    'AI_ALLOW_CLIENT_TIMEOUT',
    'OPENAI_API_KEY',
    'GEMINI_API_KEY',
    'GOOGLE_API_KEY',
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_VERSION'
];

async function withAiEnv(env, fn) {
    const previous = {};
    for (const key of envKeys) {
        previous[key] = process.env[key];
        delete process.env[key];
    }
    Object.assign(process.env, env);
    try {
        return await fn();
    } finally {
        for (const key of envKeys) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
    }
}

function makeJsonResponse(status, body) {
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: new Map([['content-type', 'application/json']]),
        async text() {
            return JSON.stringify(body);
        },
        async json() {
            return body;
        }
    };
}

function createResponse() {
    return {
        statusCode: 200,
        body: null,
        headers: {},
        status(code) {
            this.statusCode = code;
            return this;
        },
        setHeader(name, value) {
            this.headers[name] = value;
        },
        json(body) {
            this.body = body;
            return this;
        }
    };
}

test.afterEach(() => {
    global.fetch = originalFetch;
});

test('OpenAI-compatible model list is fetched from /models, deduped and sorted', async () => {
    await withAiEnv({
        AI_ENABLED: 'true',
        AI_PROVIDER: 'openai',
        AI_BASE_URL: 'https://gateway.example/v1',
        AI_MODEL: 'gpt-6-luna',
        OPENAI_API_KEY: 'secret-key'
    }, async () => {
        const calls = [];
        global.fetch = async (url, options) => {
            calls.push({ url, options });
            return makeJsonResponse(200, {
                data: [
                    { id: 'gpt-6-luna' },
                    { id: 'deepseek-v4.1-flash' },
                    { id: 'gpt-6-luna' },
                    { id: 'beam-1.0' }
                ]
            });
        };

        const result = await aiService.listAiModels({});

        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, 'https://gateway.example/v1/models');
        assert.equal(calls[0].options.method, 'GET');
        assert.equal(calls[0].options.headers.Authorization, 'Bearer secret-key');
        assert.equal(result.provider, 'openai');
        assert.equal(result.defaultModel, 'gpt-6-luna');
        assert.deepEqual(result.models, [
            { id: 'beam-1.0', label: 'beam-1.0' },
            { id: 'deepseek-v4.1-flash', label: 'deepseek-v4.1-flash' },
            { id: 'gpt-6-luna', label: 'gpt-6-luna' }
        ]);
    });
});

test('model list supports allowed client overrides and rejects disallowed ones', async () => {
    const calls = [];
    global.fetch = async (url, options) => {
        calls.push({ url, options });
        return makeJsonResponse(200, { data: [{ id: 'gpt-6-luna' }] });
    };

    await withAiEnv({
        AI_ENABLED: 'true',
        AI_PROVIDER: 'openai',
        AI_CLIENT_OVERRIDES: 'true'
    }, async () => {
        const result = await aiService.listAiModels({
            provider: 'openai',
            apiBaseUrl: 'https://client-gateway.example/v1',
            apiKey: 'client-key',
            timeoutMs: 5000
        });
        assert.equal(result.models[0].id, 'gpt-6-luna');
        assert.equal(calls[0].url, 'https://client-gateway.example/v1/models');
        assert.equal(calls[0].options.headers.Authorization, 'Bearer client-key');
    });

    await withAiEnv({
        AI_ENABLED: 'true',
        AI_PROVIDER: 'openai',
        OPENAI_API_KEY: 'server-key'
    }, async () => {
        await assert.rejects(
            () => aiService.listAiModels({ apiBaseUrl: 'https://client-gateway.example/v1' }),
            error => error.statusCode === 400 && /未允许从前端覆盖 AI API 地址/.test(error.message)
        );
        await assert.rejects(
            () => aiService.listAiModels({ timeoutMs: 5000 }),
            error => error.statusCode === 400 && /未允许从前端覆盖 AI 超时/.test(error.message)
        );
    });
});

test('Gemini model list strips models/ prefix and keeps generateContent models', async () => {
    await withAiEnv({
        AI_ENABLED: 'true',
        AI_PROVIDER: 'gemini',
        AI_BASE_URL: 'https://gemini.example/v1beta',
        GEMINI_API_KEY: 'gem-key'
    }, async () => {
        const calls = [];
        global.fetch = async (url, options) => {
            calls.push({ url, options });
            return makeJsonResponse(200, {
                models: [
                    { name: 'models/gemini-3.6-flash', displayName: 'Gemini 3.6 Flash', supportedGenerationMethods: ['generateContent'] },
                    { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
                    { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent', 'countTokens'] }
                ]
            });
        };

        const result = await aiService.listAiModels({});

        assert.equal(calls[0].url, 'https://gemini.example/v1beta/models');
        assert.equal(calls[0].options.headers['x-goog-api-key'], 'gem-key');
        assert.equal(result.provider, 'gemini');
        assert.deepEqual(result.models, [
            { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
            { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash' }
        ]);
    });
});

test('Claude model list uses Anthropic headers and display names', async () => {
    await withAiEnv({
        AI_ENABLED: 'true',
        AI_PROVIDER: 'claude',
        AI_BASE_URL: 'https://api.anthropic.com/v1',
        ANTHROPIC_API_KEY: 'ant-key',
        ANTHROPIC_VERSION: '2023-06-01'
    }, async () => {
        const calls = [];
        global.fetch = async (url, options) => {
            calls.push({ url, options });
            return makeJsonResponse(200, {
                data: [
                    { id: 'claude-opus-4-7', display_name: 'Claude Opus 4.7' },
                    { id: 'claude-sonnet-4-6', display_name: 'Claude Sonnet 4.6' }
                ]
            });
        };

        const result = await aiService.listAiModels({});

        assert.equal(calls[0].url, 'https://api.anthropic.com/v1/models?limit=1000');
        assert.equal(calls[0].options.headers['x-api-key'], 'ant-key');
        assert.equal(calls[0].options.headers['anthropic-version'], '2023-06-01');
        assert.equal(result.provider, 'claude');
        assert.deepEqual(result.models, [
            { id: 'claude-opus-4-7', label: 'Claude Opus 4.7' },
            { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' }
        ]);
    });
});

test('model list reports disabled AI, upstream errors and timeouts', async () => {
    await withAiEnv({ AI_ENABLED: 'false', AI_PROVIDER: 'openai', OPENAI_API_KEY: 'k' }, async () => {
        await assert.rejects(
            () => aiService.listAiModels({}),
            error => error.statusCode === 400 && /AI 功能未启用/.test(error.message)
        );
    });

    await withAiEnv({
        AI_ENABLED: 'true',
        AI_PROVIDER: 'openai',
        AI_BASE_URL: 'https://gateway.example/v1',
        OPENAI_API_KEY: 'bad-key'
    }, async () => {
        global.fetch = async () => makeJsonResponse(401, { error: { message: 'invalid api key' } });
        await assert.rejects(
            () => aiService.listAiModels({}),
            error => error.statusCode === 502 && /HTTP 401/.test(error.message) && /invalid api key/.test(error.message)
        );
    });

    global.fetch = (_url, options) => new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
        }, { once: true });
    });
    await assert.rejects(
        () => openaiListModels({ baseUrl: 'https://gateway.example/v1', apiKey: 'k', timeoutMs: 15 }),
        error => error.statusCode === 504 && /模型列表请求超时/.test(error.message)
    );
});

test('POST /api/ai?action=models returns the provider model list', async () => {
    let handler = null;
    registerAiRoutes({
        all(path, fn) {
            assert.equal(path, '/api/ai');
            handler = fn;
        }
    }, {});
    const originalList = aiService.listAiModels;
    let receivedBody = null;
    aiService.listAiModels = async body => {
        receivedBody = body;
        return { provider: 'openai', defaultModel: 'gpt-6-luna', models: [{ id: 'gpt-6-luna', label: 'gpt-6-luna' }] };
    };
    try {
        const res = createResponse();
        await handler({
            method: 'POST',
            query: { action: 'models' },
            body: { provider: 'openai', timeoutMs: 45000 },
            headers: {},
            ip: '10.0.0.77',
            socket: {}
        }, res);

        assert.equal(res.statusCode, 200);
        assert.equal(res.body.success, true);
        assert.equal(res.body.data.provider, 'openai');
        assert.equal(res.body.data.models[0].id, 'gpt-6-luna');
        assert.deepEqual(receivedBody, { provider: 'openai', timeoutMs: 45000 });
    } finally {
        aiService.listAiModels = originalList;
    }
});
