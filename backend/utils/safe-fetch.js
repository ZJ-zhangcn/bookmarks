/**
 * 安全的 fetch 封装
 * Node.js 20+ 原生支持 fetch，无需 undici
 */
const { assertPublicFetchUrl } = require('../middleware/security');

const MAX_REDIRECTS = 3;

/**
 * 校验 URL 是否允许访问：复用安全中间件的 DNS 解析检查，
 * 防止域名解析到内网地址或 302 跳转到内网。
 */
async function isUrlAllowed(url) {
    const allowPrivate = String(process.env.ALLOW_PRIVATE_NETWORK || '').toLowerCase() === 'true';
    if (allowPrivate) return true;

    try {
        await assertPublicFetchUrl(String(url));
        return true;
    } catch {
        return false; // 校验失败（包括解析失败）一律拒绝，避免 fail-open
    }
}

/**
 * 手动跟随重定向，每一跳都做公网校验。
 */
async function fetchWithCheckedRedirects(url, options, timeoutMs) {
    let current = String(url);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        if (!(await isUrlAllowed(current))) {
            throw new Error('不允许访问内网或本地地址');
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        let response;
        try {
            response = await fetch(current, {
                ...options,
                redirect: 'manual',
                signal: controller.signal,
                headers: {
                    'User-Agent': 'Mozilla/5.0 (compatible; BookmarkBot/1.0)',
                    ...(options.headers || {})
                }
            });
        } finally {
            clearTimeout(timer);
        }
        if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.get('location')) {
            if (hop === MAX_REDIRECTS) throw new Error('重定向次数过多');
            current = new URL(response.headers.get('location'), current).href;
            continue;
        }
        return response;
    }
    throw new Error('重定向次数过多');
}

/**
 * 安全的 fetch（使用原生 fetch）
 */
async function safeFetch(url, options = {}) {
    const timeoutMs = options.timeout || 15000;
    return fetchWithCheckedRedirects(url, options, timeoutMs);
}

/**
 * safeFetchPublicUrl 兼容包装
 */
async function safeFetchPublicUrl(url, options = {}) {
    const response = await safeFetch(url, {
        timeout: options.timeoutMs || 10000,
        headers: options.fetchOptions?.headers || {}
    });
    return { response, url };
}

/**
 * 读取有限大小的响应内容
 */
async function readLimitedArrayBuffer(response, maxBytes = 1024 * 1024) {
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    if (buffer.length > maxBytes) {
        throw new Error('响应内容过大');
    }

    return buffer;
}

module.exports = { safeFetch, isUrlAllowed, safeFetchPublicUrl, readLimitedArrayBuffer };
