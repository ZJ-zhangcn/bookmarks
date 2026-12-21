/**
 * AI 模型列表：按 Provider 协议拉取并归一化可用模型。
 */

const { isAiEnabledFlag, resolveRuntimeConfig } = require('./config');
const { createHttpError } = require('./http');
const { openaiListModels } = require('./providers/openai');
const { geminiListModels } = require('./providers/gemini');
const { claudeListModels } = require('./providers/claude');

const MIN_MODELS_TIMEOUT_MS = 3000;
const MAX_MODELS_TIMEOUT_MS = 20000;

function normalizeModelEntries(entries) {
    const seen = new Set();
    const models = [];
    for (const entry of Array.isArray(entries) ? entries : []) {
        const rawId = typeof entry === 'string' ? entry : entry?.id;
        const id = String(rawId || '').trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const rawLabel = typeof entry === 'object' && entry ? entry.label : id;
        const label = String(rawLabel || id).trim() || id;
        models.push({ id, label });
    }
    return models.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true, sensitivity: 'base' }));
}

async function listAiModels(body) {
    if (!isAiEnabledFlag()) {
        throw createHttpError(400, 'AI 功能未启用（请设置 AI_ENABLED=true）');
    }
    let cfg;
    try {
        cfg = resolveRuntimeConfig(body);
    } catch (error) {
        if (!Number.isInteger(error?.statusCode)) error.statusCode = 400;
        throw error;
    }

    const timeoutMs = Math.min(Math.max(cfg.timeoutMs || 0, MIN_MODELS_TIMEOUT_MS), MAX_MODELS_TIMEOUT_MS);
    let entries;
    if (cfg.provider === 'openai') entries = await openaiListModels({ ...cfg, timeoutMs });
    else if (cfg.provider === 'gemini') entries = await geminiListModels({ ...cfg, timeoutMs });
    else if (cfg.provider === 'claude') entries = await claudeListModels({ ...cfg, timeoutMs });
    else {
        const err = new Error(`不支持的 AI_PROVIDER: ${cfg.provider}`);
        err.statusCode = 400;
        throw err;
    }

    const models = normalizeModelEntries(entries);
    if (!models.length) {
        const err = new Error(`${cfg.provider} 未返回可用模型`);
        err.statusCode = 502;
        throw err;
    }

    return { provider: cfg.provider, defaultModel: cfg.model || '', models };
}

module.exports = {
    listAiModels,
    normalizeModelEntries
};
