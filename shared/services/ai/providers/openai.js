/**
 * OpenAI Provider
 */

const { getAiSystemPrompt, buildAiUserPrompt, buildFallbackSummary, normalizeAiMode } = require('../prompt');
const { parseAiTagsAndSummaryFromText, detectAiUpstreamErrorFromText, normalizeTagsInput, safeJsonParse } = require('../parser');
const { fetchWithTimeout, createHttpError, formatFetchCause, extractTextFromOpenAiLikeResponse, extractTextFromOpenAiSse, summarizeOpenAiLikeResponseShape } = require('../http');
const { supportsOpenAiSampling, supportsOpenAiReasoningEffort } = require('../params');
const { getAiRequestTimeoutMs } = require('../config');

const OPENAI_MAX_ATTEMPTS = 3;
const OPENAI_RETRY_DELAY_MS = 250;

async function sleep(ms) {
    await new Promise(resolve => setTimeout(resolve, ms));
}

function isAbortError(error) {
    return error?.name === 'AbortError'
        || error?.code === 'ABORT_ERR'
        || error?.cause?.name === 'AbortError';
}

function normalizeTimeoutMs(value, fallback) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function getHeaderValue(headers, name) {
    if (!headers) return '';
    if (typeof headers.get === 'function') return headers.get(name) || '';
    if (typeof headers === 'object') return headers[name] || headers[name.toLowerCase()] || '';
    return '';
}

function isTransientOpenAiGatewayError(status, detail) {
    const text = String(detail || '').toLowerCase();
    if (status === 408 || status === 429 || status === 502 || status === 504) return true;
    if (status === 503) return true;
    return text.includes('stream disconnected before completion')
        || text.includes('auth_unavailable')
        || text.includes('no auth available')
        || text.includes('temporarily unavailable')
        || text.includes('timeout')
        || text.includes('timed out');
}

async function fetchOpenAiResponseWithRetries(endpoint, requestBody, apiKey, timeoutMs, requestTimeoutMs) {
    const attemptTimeoutMs = normalizeTimeoutMs(timeoutMs, 30000);
    const totalTimeoutMs = normalizeTimeoutMs(
        requestTimeoutMs,
        getAiRequestTimeoutMs('openai', attemptTimeoutMs)
    );
    const deadline = Date.now() + totalTimeoutMs;
    let lastError = null;

    for (let attempt = 1; attempt <= OPENAI_MAX_ATTEMPTS; attempt += 1) {
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) {
            lastError = createHttpError(504, 'OpenAI 网关请求超时');
            break;
        }

        let response;
        try {
            response = await fetchWithTimeout(endpoint, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${apiKey}`,
                    'Accept': 'application/json',
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(requestBody)
            }, Math.min(attemptTimeoutMs, remainingMs));
        } catch (e) {
            if (isAbortError(e)) {
                const modelHint = requestBody?.model ? `（模型：${requestBody.model}）` : '';
                lastError = createHttpError(504, `OpenAI 网关请求超时${modelHint}，请检查模型是否可用或调大超时时间（AI_TIMEOUT_MS 或前端 AI 设置）`);
                break;
            }
            lastError = createHttpError(502, `无法连接 OpenAI 网关（${endpoint}）：${e?.message || 'network error'}${formatFetchCause(e)}`);
            if (attempt >= OPENAI_MAX_ATTEMPTS) break;
            const delayMs = Math.min(OPENAI_RETRY_DELAY_MS * attempt, Math.max(0, deadline - Date.now()));
            if (delayMs <= 0) break;
            await sleep(delayMs);
            continue;
        }

        const contentType = getHeaderValue(response.headers, 'content-type');
        const rawText = await response.text().catch(() => '');
        const data = safeJsonParse(rawText);
        if (response.ok) return { contentType, rawText, data };

        const detail = data?.error?.message || '';
        const fallback = !detail && rawText ? `：${String(rawText).trim().slice(0, 200)}` : '';
        const message = `OpenAI 网关错误（HTTP ${response.status}）${detail ? `：${detail}` : fallback}`;
        lastError = createHttpError(502, message);

        if (attempt < OPENAI_MAX_ATTEMPTS && isTransientOpenAiGatewayError(response.status, detail || rawText)) {
            const delayMs = Math.min(OPENAI_RETRY_DELAY_MS * attempt, Math.max(0, deadline - Date.now()));
            if (delayMs > 0) {
                await sleep(delayMs);
                continue;
            }
        }
        throw lastError;
    }

    throw lastError || createHttpError(504, 'OpenAI 网关请求超时');
}

async function openaiGenerateWithConfig({ name, url, description, tagsHint, categories, mode, baseUrl, apiKey, model, timeoutMs, requestTimeoutMs, generationParams }) {
    const userPayload = {
        name: String(name || '').slice(0, 200),
        url: String(url || '').slice(0, 2000),
        description: String(description || '').slice(0, 500),
        tagsHint: String(tagsHint || '').slice(0, 200),
        categories: Array.isArray(categories) ? categories : []
    };

    const systemPrompt = getAiSystemPrompt(mode);
    const userPrompt = buildAiUserPrompt(userPayload, mode);

    const endpoint = `${String(baseUrl || '').replace(/\/+$/, '')}/chat/completions`;
    const params = generationParams || { maxTokens: 280, temperature: 0 };
    const requestBody = {
        model,
        messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
        ],
        stream: false
    };

    if (supportsOpenAiReasoningEffort(model, baseUrl)) {
        requestBody.max_completion_tokens = params.maxTokens;
    } else {
        requestBody.max_tokens = params.maxTokens;
    }

    if (supportsOpenAiSampling(model, baseUrl)) {
        if (params.temperature !== undefined) requestBody.temperature = params.temperature;
        if (params.topP !== undefined) requestBody.top_p = params.topP;
    }

    if (params.reasoningEffort && supportsOpenAiReasoningEffort(model, baseUrl)) {
        requestBody.reasoning_effort = params.reasoningEffort;
    }

    const { contentType, rawText, data } = await fetchOpenAiResponseWithRetries(endpoint, requestBody, apiKey, timeoutMs, requestTimeoutMs);

    const isSse = contentType.includes('text/event-stream') || /^\s*data:\s*\{/.test(rawText);
    const text = data
        ? extractTextFromOpenAiLikeResponse(data)
        : (isSse ? extractTextFromOpenAiSse(rawText) : rawText);
    console.log('[AI OpenAI] raw text from model:', text);
    const upstreamErr = detectAiUpstreamErrorFromText(text);
    if (upstreamErr) throw createHttpError(upstreamErr.statusCode, upstreamErr.message);
    const parsed = parseAiTagsAndSummaryFromText(text);
    const { tags, category, newCategory } = parsed;
    let { summary } = parsed;
    console.log('[AI OpenAI] parsed result:', { tags, summary, category, newCategory });
    if (normalizeAiMode(mode) === 'refine' && !summary) {
        const effectiveTags = tags.length ? tags : normalizeTagsInput(tagsHint);
        summary = buildFallbackSummary({ name, url, tags: effectiveTags });
    }
    if (!tags.length && !summary) {
        if (!rawText) {
            throw createHttpError(502, `OpenAI 网关返回内容无法解析（响应为空）。content-type=${contentType || '-'}; endpoint=${endpoint}`);
        }
        if (isSse) {
            throw createHttpError(502, `OpenAI 网关返回内容无法解析（SSE 未包含可用文本片段）。content-type=${contentType || '-'}; raw=${String(rawText).trim().slice(0, 200)}`);
        }
        const hint = data
            ? summarizeOpenAiLikeResponseShape(data)
            : `content-type=${contentType || '-'}; raw=${String(rawText).trim().slice(0, 200)}`;
        throw createHttpError(502, `OpenAI 网关返回内容无法解析（内容为空或格式异常）。${hint}`);
    }
    return { tags, summary, category, newCategory, provider: 'openai', model };
}

async function openaiListModels({ baseUrl, apiKey, timeoutMs }) {
    const endpoint = `${String(baseUrl || '').replace(/\/+$/, '')}/models`;
    let response;
    try {
        response = await fetchWithTimeout(endpoint, {
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${apiKey}`,
                'Accept': 'application/json'
            }
        }, timeoutMs);
    } catch (e) {
        if (isAbortError(e)) throw createHttpError(504, 'OpenAI 模型列表请求超时');
        throw createHttpError(502, `无法连接 OpenAI 网关（${endpoint}）：${e?.message || 'network error'}${formatFetchCause(e)}`);
    }

    const rawText = await response.text().catch(() => '');
    const data = safeJsonParse(rawText);
    if (!response.ok) {
        const detail = data?.error?.message || (!data && rawText ? `：${String(rawText).trim().slice(0, 200)}` : '');
        throw createHttpError(502, `OpenAI 网关错误（HTTP ${response.status}）${detail || ''}`);
    }

    const list = Array.isArray(data?.data) ? data.data
        : Array.isArray(data?.models) ? data.models
            : Array.isArray(data) ? data : [];
    return list.map(item => {
        if (typeof item === 'string') {
            const id = item.trim();
            return id ? { id, label: id } : null;
        }
        const id = String(item?.id || item?.name || '').trim();
        if (!id) return null;
        return { id, label: String(item?.display_name || item?.displayName || id).trim() || id };
    }).filter(Boolean);
}

module.exports = {
    openaiGenerateWithConfig,
    openaiListModels
};
