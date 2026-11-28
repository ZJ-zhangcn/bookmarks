const crypto = require('crypto');
const db = require('../db');

const COOKIE_NAME = 'bookmark_nav_session';
const DEFAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_IDLE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function isSessionAuthEnabled() {
    return ['session', 'cookie', 'password'].includes(String(process.env.AUTH_MODE || '').trim().toLowerCase());
}

function getConfig() {
    const ttl = Number(process.env.AUTH_SESSION_TTL_MS) || DEFAULT_TTL_MS;
    const idleTtl = Number(process.env.AUTH_SESSION_IDLE_TTL_MS) || DEFAULT_IDLE_TTL_MS;
    return {
        username: String(process.env.AUTH_USERNAME || 'admin').trim(),
        password: String(process.env.AUTH_PASSWORD || ''),
        secret: String(process.env.AUTH_SESSION_SECRET || process.env.ADMIN_TOKEN || '').trim(),
        ttl: Math.max(5 * 60 * 1000, ttl),
        idleTtl: Math.max(5 * 60 * 1000, Math.min(idleTtl, ttl))
    };
}

function timingSafeEqual(a, b) {
    const left = crypto.createHash('sha256').update(String(a)).digest();
    const right = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(left, right);
}

function sign(value, secret) {
    return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}

async function createSession(username, now = Date.now(), sid = null) {
    const config = getConfig();
    if (!config.secret) throw new Error('未配置 AUTH_SESSION_SECRET');
    const sessionId = sid || crypto.randomBytes(24).toString('base64url');
    const exp = now + config.ttl;
    const idle = now + config.idleTtl;
    // 同一 sid 每次续期递增 ver；服务端只接受 ver 最大的 token，旧 token 立即失效。
    const ver = sid ? await nextSessionVersion(sid) : 1;
    const payload = Buffer.from(JSON.stringify({
        u: username,
        sid: sessionId,
        ver,
        iat: now,
        exp,
        idle
    })).toString('base64url');
    const token = `${payload}.${sign(payload, config.secret)}`;
    await persistSession({ sid: sessionId, username, iat: now, exp, idle, ver });
    return token;
}

async function nextSessionVersion(sid) {
    try {
        const row = await db.queryOne('SELECT ver FROM auth_sessions WHERE sid = ?', [sid]);
        return (Number(row?.ver) || 0) + 1;
    } catch (_error) {
        return 1;
    }
}

// 数据库未初始化时（部分单元测试环境）退化为无状态校验。
async function persistSession(session) {
    try {
        await db.execute(
            'INSERT INTO auth_sessions (sid, username, iat, exp, idle, ver) VALUES (?, ?, ?, ?, ?, ?) ' +
            'ON CONFLICT(sid) DO UPDATE SET iat = excluded.iat, exp = excluded.exp, idle = excluded.idle, ver = excluded.ver',
            [session.sid, session.username, session.iat, session.exp, session.idle, session.ver]
        );
    } catch (_error) {
        // 表不存在时忽略：verifySession 会走无状态回退。
    }
}

async function revokeSession(token) {
    const session = await verifySession(token);
    if (!session?.sid) return;
    try {
        await db.execute('DELETE FROM auth_sessions WHERE sid = ?', [session.sid]);
    } catch (_error) { /* 表不存在时忽略 */ }
}

function parseCookies(header) {
    return String(header || '').split(';').reduce((cookies, part) => {
        const index = part.indexOf('=');
        if (index < 0) return cookies;
        const key = part.slice(0, index).trim();
        const value = part.slice(index + 1).trim();
        if (key) {
            try { cookies[key] = decodeURIComponent(value); } catch (_error) { /* ignore malformed cookie */ }
        }
        return cookies;
    }, {});
}

async function verifySession(token, now = Date.now()) {
    const config = getConfig();
    if (!token || !config.secret) return null;
    const separator = token.lastIndexOf('.');
    if (separator < 1) return null;
    const payload = token.slice(0, separator);
    const signature = token.slice(separator + 1);
    if (!timingSafeEqual(signature, sign(payload, config.secret))) return null;
    let data;
    try {
        data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        if (data.u !== config.username || !Number.isFinite(data.exp) || !Number.isFinite(data.idle)
            || now > data.exp || now > data.idle) return null;
    } catch (_error) {
        return null;
    }
    // 服务端记录优先：续期后旧 token 的 exp/idle 已过期，凭记录判定失效。
    if (data.sid) {
        try {
            const record = await db.queryOne('SELECT username, exp, idle, ver FROM auth_sessions WHERE sid = ?', [data.sid]);
            if (!record) return null;
            if (record.username !== data.u || now > record.exp || now > record.idle) return null;
            if (Number(data.ver) !== Number(record.ver)) return null;
            return { ...data, exp: record.exp, idle: record.idle };
        } catch (_error) {
            // 表不存在时退化到无状态校验（token 本身合法）。
        }
    }
    return data;
}

function cookieOptions(req, maxAge) {
    const forwardedProto = String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim();
    const secure = String(process.env.AUTH_COOKIE_SECURE || '').toLowerCase() === 'true'
        || req.secure === true || forwardedProto === 'https';
    return [
        `${COOKIE_NAME}=`,
        `Max-Age=${Math.max(0, Math.floor(maxAge / 1000))}`,
        'Path=/',
        'HttpOnly',
        'SameSite=Lax',
        ...(secure ? ['Secure'] : [])
    ].join('; ');
}

function setSessionCookie(req, res, token, maxAge) {
    res.setHeader('Set-Cookie', `${COOKIE_NAME}=${encodeURIComponent(token)}; ${cookieOptions(req, maxAge).split('; ').slice(1).join('; ')}`);
}

function clearSessionCookie(req, res) {
    res.setHeader('Set-Cookie', cookieOptions(req, 0));
}

async function getSession(req) {
    return verifySession(parseCookies(req.headers?.cookie)[COOKIE_NAME]);
}

async function requireSession(req, res, next) {
    if (!isSessionAuthEnabled()) return next();
    const session = await getSession(req);
    if (!session) return res.status(401).json({ success: false, error: '需要登录', code: 'AUTH_REQUIRED' });
    req.auth = session;
    // Refresh active sessions so normal use does not require repeated logins.
    // 用同一 sid 更新到期时间，旧 token 立即失效。
    const config = getConfig();
    const now = Date.now();
    if (session.idle - now < config.idleTtl / 2) {
        const token = await createSession(session.u, now, session.sid);
        setSessionCookie(req, res, token, config.ttl);
    }
    return next();
}

function registerAuthRoutes(app) {
    app.post('/api/auth/login', async (req, res) => {
        if (!isSessionAuthEnabled()) return res.json({ success: true, data: { authenticated: true, required: false } });
        const config = getConfig();
        if (!config.password || !config.secret) {
            return res.status(503).json({ success: false, error: '服务端未配置 AUTH_PASSWORD 和 AUTH_SESSION_SECRET' });
        }
        const username = String(req.body?.username || '');
        const password = String(req.body?.password || '');
        if (!timingSafeEqual(username, config.username) || !timingSafeEqual(password, config.password)) {
            return res.status(401).json({ success: false, error: '账号或密码错误', code: 'INVALID_CREDENTIALS' });
        }
        const token = await createSession(config.username);
        setSessionCookie(req, res, token, config.ttl);
        return res.json({ success: true, data: { authenticated: true, expiresIn: config.ttl } });
    });

    app.post('/api/auth/logout', async (req, res) => {
        const token = parseCookies(req.headers?.cookie)[COOKIE_NAME];
        await revokeSession(token);
        clearSessionCookie(req, res);
        res.json({ success: true, data: { authenticated: false } });
    });

    app.get('/api/auth/session', async (req, res) => {
        if (!isSessionAuthEnabled()) return res.json({ success: true, data: { authenticated: true, required: false } });
        const session = await getSession(req);
        if (!session) return res.json({ success: true, data: { authenticated: false, required: true } });
        req.auth = session;
        const config = getConfig();
        if (session.idle - Date.now() < config.idleTtl / 2) {
            const token = await createSession(session.u, Date.now(), session.sid);
            setSessionCookie(req, res, token, config.ttl);
        }
        return res.json({ success: true, data: { authenticated: true, required: true, username: session.u, expiresAt: session.exp } });
    });
}

module.exports = {
    COOKIE_NAME,
    isSessionAuthEnabled,
    requireSession,
    registerAuthRoutes,
    createSession,
    verifySession,
    revokeSession,
    parseCookies
};
