/**
 * AI 功能模块
 */
import { DOM } from './dom.js';
import * as state from './state.js';
import { showToast } from './ux.js';
import { apiRequest } from './api-client.js';

const DEFAULT_AI_GENERATE_TIMEOUT_MS = 60000;
const AI_GENERATE_TIMEOUT_MARGIN_MS = 5000;
const OPENAI_RETRY_OVERHEAD_MS = 5000;
const AI_TIMEOUT_MIN_MS = 1000;
const AI_TIMEOUT_MAX_MS = 300000;
const AI_MODELS_REQUEST_TIMEOUT_MS = 25000;

let aiModelsRequestSeq = 0;

function normalizeClientTimeoutMs(value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    return Math.min(AI_TIMEOUT_MAX_MS, Math.max(AI_TIMEOUT_MIN_MS, Math.round(parsed)));
}

function normalizeModelEntries(models) {
    const seen = new Set();
    const entries = [];
    for (const item of Array.isArray(models) ? models : []) {
        const id = String(typeof item === 'string' ? item : item?.id || '').trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const label = String(typeof item === 'object' && item ? item.label || id : id).trim() || id;
        entries.push({ id, label });
    }
    return entries;
}

function formatTimeoutSeconds(ms) {
    const value = Number(ms);
    if (!Number.isFinite(value) || value <= 0) return '默认';
    const seconds = value / 1000;
    return `${Number.isInteger(seconds) ? seconds : seconds.toFixed(1)}s`;
}

export function resolveAiGenerateTimeoutMs(aiStatus = state.aiStatus, clientSettings = getAiClientSettings()) {
    const clientTimeoutMs = normalizeClientTimeoutMs(clientSettings?.timeoutMs);
    if (clientTimeoutMs > 0 && aiStatus?.allowClientTimeout) {
        const activeProvider = String(
            (aiStatus.allowClientProvider && clientSettings?.provider) || aiStatus.provider || ''
        ).trim().toLowerCase();
        const serverBudget = activeProvider === 'openai'
            ? clientTimeoutMs + OPENAI_RETRY_OVERHEAD_MS
            : clientTimeoutMs;
        return serverBudget + AI_GENERATE_TIMEOUT_MARGIN_MS;
    }
    const serverBudget = Number(aiStatus?.requestTimeoutMs);
    if (Number.isFinite(serverBudget) && serverBudget > 0) {
        return serverBudget + AI_GENERATE_TIMEOUT_MARGIN_MS;
    }
    return DEFAULT_AI_GENERATE_TIMEOUT_MS;
}

export function getAiClientSettings() {
    return {
        apiBaseUrl: localStorage.getItem(state.AI_CLIENT_STORAGE.apiBaseUrl) || '',
        apiKey: localStorage.getItem(state.AI_CLIENT_STORAGE.apiKey) || '',
        model: localStorage.getItem(state.AI_CLIENT_STORAGE.model) || '',
        provider: localStorage.getItem(state.AI_CLIENT_STORAGE.provider) || '',
        timeoutMs: normalizeClientTimeoutMs(localStorage.getItem(state.AI_CLIENT_STORAGE.timeoutMs))
    };
}

export function getAiSettingsFromUi() {
    const stored = getAiClientSettings();
    if (!DOM.aiApiBaseUrl || !DOM.aiProvider || !DOM.aiApiKey) return stored;
    let timeoutMs = stored.timeoutMs;
    if (DOM.aiTimeoutMs) {
        const timeoutRaw = String(DOM.aiTimeoutMs.value || '').trim();
        timeoutMs = timeoutRaw === '' ? 0 : normalizeClientTimeoutMs(Number(timeoutRaw) * 1000);
    }
    return {
        apiBaseUrl: String(DOM.aiApiBaseUrl.value || '').trim(),
        apiKey: String(DOM.aiApiKey.value || '').trim(),
        model: DOM.aiModel ? String(DOM.aiModel.value || '').trim() : stored.model,
        provider: String(DOM.aiProvider.value || '').trim(),
        timeoutMs
    };
}

export function renderAiModelOptions(models = [], selected = '') {
    if (!DOM.aiModel) return;
    const current = String(selected ?? DOM.aiModel.value ?? '').trim();
    const serverModel = String(state.aiStatus?.model || '').trim();
    const entries = normalizeModelEntries(models);
    if (current && !entries.some(entry => entry.id === current)) {
        entries.unshift({ id: current, label: `${current}（当前）` });
    }
    const optionData = [{
        value: '',
        label: serverModel ? `跟随服务器默认（${serverModel}）` : '跟随服务器默认'
    }];
    for (const entry of entries) {
        const label = entry.label && entry.label !== entry.id ? `${entry.id} · ${entry.label}` : entry.id;
        optionData.push({ value: entry.id, label });
    }
    DOM.aiModel.innerHTML = '';
    for (const item of optionData) {
        const option = document.createElement('option');
        option.value = item.value;
        option.textContent = item.label;
        DOM.aiModel.appendChild(option);
    }
    DOM.aiModel.value = current;
}

function setAiModelHint(text, { error = false } = {}) {
    if (!DOM.aiModelHint) return;
    DOM.aiModelHint.textContent = text;
    DOM.aiModelHint.classList?.toggle?.('ai-hint-error', Boolean(error));
}

export function loadAiClientSettingsToUi() {
    const cfg = getAiClientSettings();
    if (DOM.aiApiBaseUrl) DOM.aiApiBaseUrl.value = cfg.apiBaseUrl;
    if (DOM.aiProvider) DOM.aiProvider.value = cfg.provider;
    if (DOM.aiApiKey) DOM.aiApiKey.value = cfg.apiKey;
    if (DOM.aiTimeoutMs) DOM.aiTimeoutMs.value = cfg.timeoutMs > 0 ? String(Math.round(cfg.timeoutMs / 1000)) : '';
    renderAiModelOptions([], cfg.model);
}

export function saveAiClientSettingsFromUi() {
    if (!DOM.aiApiBaseUrl || !DOM.aiApiKey || !DOM.aiModel || !DOM.aiProvider) return;
    const timeoutRaw = DOM.aiTimeoutMs ? String(DOM.aiTimeoutMs.value || '').trim() : '';
    let timeoutMs = 0;
    if (timeoutRaw !== '') {
        const seconds = Number(timeoutRaw);
        if (!Number.isFinite(seconds) || seconds < AI_TIMEOUT_MIN_MS / 1000 || seconds > AI_TIMEOUT_MAX_MS / 1000) {
            showToast(`超时时间需在 ${AI_TIMEOUT_MIN_MS / 1000}–${AI_TIMEOUT_MAX_MS / 1000} 秒之间`, 'warning');
            return;
        }
        if (state.aiStatus?.enabled && !state.aiStatus?.allowClientTimeout) {
            showToast('服务器未允许前端覆盖超时（需开启 AI_ALLOW_CLIENT_TIMEOUT 或 AI_CLIENT_OVERRIDES）', 'warning');
            return;
        }
        timeoutMs = Math.round(seconds * 1000);
    }
    localStorage.setItem(state.AI_CLIENT_STORAGE.apiBaseUrl, DOM.aiApiBaseUrl.value.trim());
    localStorage.setItem(state.AI_CLIENT_STORAGE.apiKey, DOM.aiApiKey.value.trim());
    localStorage.setItem(state.AI_CLIENT_STORAGE.model, DOM.aiModel.value.trim());
    localStorage.setItem(state.AI_CLIENT_STORAGE.provider, DOM.aiProvider.value.trim());
    if (timeoutMs > 0) localStorage.setItem(state.AI_CLIENT_STORAGE.timeoutMs, String(timeoutMs));
    else localStorage.removeItem(state.AI_CLIENT_STORAGE.timeoutMs);
    updateAiSettingsServerHint();
    updateAiUiVisibility();
    showToast('AI 设置已保存到当前浏览器', 'success');
    refreshAiModelOptions({ silent: true });
}

export function clearAiClientSettings() {
    localStorage.removeItem(state.AI_CLIENT_STORAGE.apiBaseUrl);
    localStorage.removeItem(state.AI_CLIENT_STORAGE.apiKey);
    localStorage.removeItem(state.AI_CLIENT_STORAGE.model);
    localStorage.removeItem(state.AI_CLIENT_STORAGE.provider);
    localStorage.removeItem(state.AI_CLIENT_STORAGE.timeoutMs);
    loadAiClientSettingsToUi();
    updateAiSettingsServerHint();
    updateAiUiVisibility();
    showToast('AI 设置已清除', 'success');
    refreshAiModelOptions({ silent: true });
}

export function updateAiSettingsServerHint() {
    const enabled = Boolean(state.aiStatus && state.aiStatus.enabled);
    const allowTimeout = Boolean(state.aiStatus?.allowClientTimeout);
    if (DOM.aiTimeoutMs) {
        DOM.aiTimeoutMs.disabled = enabled && !allowTimeout;
    }
    if (DOM.aiTimeoutHint) {
        if (!enabled) {
            DOM.aiTimeoutHint.textContent = '留空则使用服务器默认值';
        } else if (allowTimeout) {
            DOM.aiTimeoutHint.textContent = `留空则使用服务器默认值（${formatTimeoutSeconds(state.aiStatus?.timeoutMs)}）；设置后仅保存在当前浏览器`;
        } else {
            DOM.aiTimeoutHint.textContent = '服务器未允许前端覆盖超时（可设置 AI_ALLOW_CLIENT_TIMEOUT=true 或 AI_CLIENT_OVERRIDES=true 放开）';
        }
    }
    if (!DOM.aiSettingsServerHint) return;

    const provider = state.aiStatus?.provider ? String(state.aiStatus.provider).toUpperCase() : 'AI';
    const serverModel = state.aiStatus?.model ? String(state.aiStatus.model) : '';
    const allowKey = Boolean(state.aiStatus?.allowClientKey);
    const allowBaseUrl = Boolean(state.aiStatus?.allowClientBaseUrl);
    const allowProvider = Boolean(state.aiStatus?.allowClientProvider);
    const hasServerKey = Boolean(state.aiStatus?.hasServerKey);

    if (!enabled) {
        DOM.aiSettingsServerHint.textContent = '服务器未开启 AI（AI_ENABLED!=true）';
        return;
    }

    const lines = [];
    lines.push(`${provider}${serverModel ? ` · 默认模型 ${serverModel}` : ''}`);
    lines.push(hasServerKey ? '服务器已配置 Key' : '服务器未配置 Key');
    if (Number.isFinite(Number(state.aiStatus?.timeoutMs))) {
        lines.push(`默认超时 ${formatTimeoutSeconds(state.aiStatus.timeoutMs)}（总预算 ${formatTimeoutSeconds(state.aiStatus.requestTimeoutMs)}）`);
    }
    lines.push(allowKey ? '允许前端传入 Key' : '不允许前端传入 Key');
    lines.push(allowBaseUrl ? '允许前端覆盖 API 地址' : '不允许前端覆盖 API 地址');
    lines.push(allowProvider ? '允许前端覆盖 Provider' : '不允许前端覆盖 Provider');
    lines.push(allowTimeout ? '允许前端覆盖超时' : '不允许前端覆盖超时');
    DOM.aiSettingsServerHint.textContent = lines.join('\n');
}

export async function refreshAiModelOptions({ silent = false } = {}) {
    if (!DOM.aiModel) return [];
    const cfg = getAiSettingsFromUi();
    if (state.aiStatus && !state.aiStatus.enabled) {
        renderAiModelOptions([], cfg.model);
        setAiModelHint('服务器未开启 AI，无法获取模型列表');
        return [];
    }
    const status = state.aiStatus || {};
    const payload = {};
    if (cfg.provider && status.allowClientProvider) payload.provider = cfg.provider;
    if (cfg.apiBaseUrl && status.allowClientBaseUrl) payload.apiBaseUrl = cfg.apiBaseUrl;
    if (cfg.apiKey && status.allowClientKey) payload.apiKey = cfg.apiKey;
    if (cfg.timeoutMs > 0 && status.allowClientTimeout) payload.timeoutMs = cfg.timeoutMs;

    const seq = ++aiModelsRequestSeq;
    const selected = cfg.model || '';
    if (DOM.aiRefreshModelsBtn) DOM.aiRefreshModelsBtn.disabled = true;
    setAiModelHint('正在从提供商获取模型列表...');
    try {
        const data = await apiRequest('/api/ai?action=models', {
            method: 'POST',
            json: payload,
            timeoutMs: AI_MODELS_REQUEST_TIMEOUT_MS
        }, { toast: false });
        if (seq !== aiModelsRequestSeq) return [];
        const models = normalizeModelEntries(data?.models);
        renderAiModelOptions(models, selected);
        const providerName = String(data?.provider || status.provider || '').toUpperCase();
        if (models.length) {
            setAiModelHint(`已从 ${providerName || '提供商'} 获取 ${models.length} 个模型，当前选择：${DOM.aiModel.value || '跟随服务器默认'}`);
        } else {
            setAiModelHint('提供商未返回可用模型，保留当前选择', { error: true });
        }
        return models;
    } catch (error) {
        if (seq !== aiModelsRequestSeq) return [];
        renderAiModelOptions([], selected);
        const message = String(error?.message || '未知错误');
        setAiModelHint(`获取模型列表失败：${message}（保留当前选择）`, { error: true });
        if (!silent) showToast(`获取模型列表失败：${message}`, 'error');
        return [];
    } finally {
        if (seq === aiModelsRequestSeq && DOM.aiRefreshModelsBtn) DOM.aiRefreshModelsBtn.disabled = false;
    }
}

export function updateAiUiVisibility() {
    if (!DOM.bookmarkAiActions || !DOM.aiStatusHint) return;
    DOM.aiStatusHint.classList?.remove?.('ai-hint-error');
    DOM.aiStatusHint.title = '';
    const enabled = Boolean(state.aiStatus && state.aiStatus.enabled);
    DOM.bookmarkAiActions.style.display = enabled ? '' : 'none';
    if (enabled) {
        const clientSettings = getAiClientSettings();
        const configuredProvider = String(clientSettings.provider || '').trim();
        const activeProvider = state.aiStatus.allowClientProvider && configuredProvider
            ? configuredProvider
            : state.aiStatus.provider;
        const provider = activeProvider ? String(activeProvider).toUpperCase() : 'AI';
        const configuredModel = String(clientSettings.model || '').trim();
        const modelName = configuredModel || state.aiStatus.model;
        const model = modelName ? ` · ${modelName}` : '';
        DOM.aiStatusHint.textContent = `${provider}${model}`;
    } else {
        DOM.aiStatusHint.textContent = '';
    }
}

export function setAiButtonsDisabled(disabled) {
    for (const button of [DOM.aiGenerateBtn, DOM.aiRefineBtn]) {
        if (!button) continue;
        button.disabled = Boolean(disabled);
        if (disabled) button.setAttribute?.('aria-busy', 'true');
        else button.removeAttribute?.('aria-busy');
    }
}

export function buildLocalFallbackSummary({ name, url, tags }) {
    const safeName = String(name || '').trim();
    const safeUrl = String(url || '').trim();
    const tag0 = Array.isArray(tags) && tags[0] ? String(tags[0]).trim() : '';

    let host = '';
    try { host = new URL(safeUrl).hostname.replace(/^www\./, ''); } catch {}

    const subject = safeName || host || '该站点';
    if (tag0) return `${subject}：${tag0}相关站点`.slice(0, 40);
    return `${subject}：常用网站`.slice(0, 40);
}
