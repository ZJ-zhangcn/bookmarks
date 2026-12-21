const test = require('node:test');
const assert = require('node:assert/strict');

function loadAiConfigWithEnv(env = {}) {
    const configPath = require.resolve('../shared/services/ai/config');
    const paramsPath = require.resolve('../shared/services/ai/params');
    delete require.cache[configPath];
    delete require.cache[paramsPath];
    const previous = { ...process.env };
    for (const key of [
        'AI_CLIENT_OVERRIDES',
        'AI_ALLOW_CLIENT_KEY',
        'AI_ALLOW_CLIENT_BASE_URL',
        'AI_ALLOW_CLIENT_PROVIDER',
        'AI_ALLOW_CLIENT_PARAMS',
        'AI_ALLOW_CLIENT_TIMEOUT',
        'AI_ALLOW_PRIVATE_BASE_URL',
        'AI_TIMEOUT_MS',
        'AI_ENABLED',
        'AI_PROVIDER',
        'AI_MODEL',
        'AI_BASE_URL',
        'OPENAI_API_KEY',
        'GEMINI_API_KEY',
        'GOOGLE_API_KEY',
        'ANTHROPIC_API_KEY'
    ]) {
        if (!(key in env)) delete process.env[key];
    }
    Object.assign(process.env, env);
    const config = require('../shared/services/ai/config');
    return { config, restore: () => { process.env = previous; } };
}

test('AI_CLIENT_OVERRIDES=true enables all client override permissions', () => {
    const { config, restore } = loadAiConfigWithEnv({ AI_CLIENT_OVERRIDES: 'true' });

    try {
        const status = config.getAiPublicStatus();

        assert.equal(status.allowClientKey, true);
        assert.equal(status.allowClientBaseUrl, true);
        assert.equal(status.allowClientProvider, true);
        assert.equal(status.allowClientParams, true);
        assert.equal(status.allowClientTimeout, true);
    } finally {
        restore();
    }
});

test('legacy AI_ALLOW_CLIENT_KEY still enables only client key override', () => {
    const { config, restore } = loadAiConfigWithEnv({ AI_ALLOW_CLIENT_KEY: 'true' });

    try {
        const status = config.getAiPublicStatus();

        assert.equal(status.allowClientKey, true);
        assert.equal(status.allowClientBaseUrl, false);
        assert.equal(status.allowClientProvider, false);
        assert.equal(status.allowClientParams, false);
        assert.equal(status.allowClientTimeout, false);
    } finally {
        restore();
    }
});

test('AI_CLIENT_OVERRIDES=false can disable legacy granular override flags', () => {
    const { config, restore } = loadAiConfigWithEnv({
        AI_CLIENT_OVERRIDES: 'false',
        AI_ALLOW_CLIENT_KEY: 'true',
        AI_ALLOW_CLIENT_BASE_URL: 'true',
        AI_ALLOW_CLIENT_PROVIDER: 'true',
        AI_ALLOW_CLIENT_PARAMS: 'true',
        AI_ALLOW_CLIENT_TIMEOUT: 'true'
    });

    try {
        const status = config.getAiPublicStatus();

        assert.equal(status.allowClientKey, false);
        assert.equal(status.allowClientBaseUrl, false);
        assert.equal(status.allowClientProvider, false);
        assert.equal(status.allowClientParams, false);
        assert.equal(status.allowClientTimeout, false);
    } finally {
        restore();
    }
});

test('AI public status exposes per-attempt and total request timeout budgets', () => {
    const { config, restore } = loadAiConfigWithEnv({
        AI_PROVIDER: 'openai',
        AI_TIMEOUT_MS: '30000'
    });

    try {
        const status = config.getAiPublicStatus();

        assert.equal(status.timeoutMs, 30000);
        assert.equal(status.requestTimeoutMs, 35000);
    } finally {
        restore();
    }
});

test('invalid AI_TIMEOUT_MS falls back to the 30 second default', () => {
    const { config, restore } = loadAiConfigWithEnv({
        AI_PROVIDER: 'openai',
        AI_TIMEOUT_MS: 'not-a-number'
    });

    try {
        const status = config.getAiPublicStatus();

        assert.equal(status.timeoutMs, 30000);
        assert.equal(status.requestTimeoutMs, 35000);
    } finally {
        restore();
    }
});

test('non-OpenAI providers use a single request timeout budget', () => {
    const { config, restore } = loadAiConfigWithEnv({
        AI_PROVIDER: 'gemini',
        AI_TIMEOUT_MS: '12000'
    });

    try {
        const status = config.getAiPublicStatus();

        assert.equal(status.timeoutMs, 12000);
        assert.equal(status.requestTimeoutMs, 12000);
    } finally {
        restore();
    }
});

test('ALLOW_PRIVATE_NETWORK=true allows private AI base URLs without legacy AI flag', () => {
    const { config, restore } = loadAiConfigWithEnv({ ALLOW_PRIVATE_NETWORK: 'true' });

    try {
        assert.equal(config.normalizeBaseUrl('http://127.0.0.1:11434/v1'), 'http://127.0.0.1:11434/v1');
    } finally {
        restore();
    }
});

test('AI_ALLOW_CLIENT_TIMEOUT=true allows only timeout override and exposes safe bounds', () => {
    const { config, restore } = loadAiConfigWithEnv({
        AI_ENABLED: 'true',
        AI_PROVIDER: 'openai',
        OPENAI_API_KEY: 'test-key',
        AI_ALLOW_CLIENT_TIMEOUT: 'true'
    });

    try {
        const status = config.getAiPublicStatus();

        assert.equal(status.allowClientTimeout, true);
        assert.equal(status.allowClientKey, false);
        assert.equal(status.allowClientBaseUrl, false);
        assert.equal(status.allowClientProvider, false);
        assert.equal(status.minTimeoutMs, 1000);
        assert.equal(status.maxTimeoutMs, 300000);

        const cfg = config.resolveRuntimeConfig({ timeoutMs: 45000 });
        assert.equal(cfg.timeoutMs, 45000);
        assert.equal(cfg.requestTimeoutMs, 50000);
    } finally {
        restore();
    }
});

test('timeout override is rejected unless the server allows it', () => {
    const { config, restore } = loadAiConfigWithEnv({
        AI_ENABLED: 'true',
        AI_PROVIDER: 'openai',
        OPENAI_API_KEY: 'test-key'
    });

    try {
        assert.equal(config.getAiPublicStatus().allowClientTimeout, false);
        assert.throws(
            () => config.resolveRuntimeConfig({ timeoutMs: 45000 }),
            /未允许从前端覆盖 AI 超时/
        );
    } finally {
        restore();
    }
});

test('timeout override is clamped to safe bounds and rejects invalid values', () => {
    const { config, restore } = loadAiConfigWithEnv({
        AI_ENABLED: 'true',
        AI_PROVIDER: 'openai',
        OPENAI_API_KEY: 'test-key',
        AI_ALLOW_CLIENT_TIMEOUT: 'true'
    });

    try {
        assert.equal(config.resolveRuntimeConfig({ timeoutMs: 10 }).timeoutMs, 1000);
        assert.equal(config.resolveRuntimeConfig({ timeoutMs: 10 }).requestTimeoutMs, 6000);
        assert.equal(config.resolveRuntimeConfig({ timeoutMs: 999999 }).timeoutMs, 300000);
        assert.equal(config.resolveRuntimeConfig({ timeoutMs: 999999 }).requestTimeoutMs, 305000);
        assert.throws(() => config.resolveRuntimeConfig({ timeoutMs: 'abc' }), /必须是大于 0 的毫秒数/);
        assert.throws(() => config.resolveRuntimeConfig({ timeoutMs: 0 }), /必须是大于 0 的毫秒数/);
        assert.throws(() => config.resolveRuntimeConfig({ timeoutMs: -5 }), /必须是大于 0 的毫秒数/);
    } finally {
        restore();
    }
});

test('non-OpenAI providers use the client timeout as the total request budget', () => {
    const { config, restore } = loadAiConfigWithEnv({
        AI_ENABLED: 'true',
        AI_PROVIDER: 'gemini',
        GEMINI_API_KEY: 'test-key',
        AI_ALLOW_CLIENT_TIMEOUT: 'true'
    });

    try {
        const cfg = config.resolveRuntimeConfig({ timeoutMs: 45000 });
        assert.equal(cfg.timeoutMs, 45000);
        assert.equal(cfg.requestTimeoutMs, 45000);
    } finally {
        restore();
    }
});
