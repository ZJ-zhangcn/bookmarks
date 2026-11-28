const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

function loadAuth(env) {
    const path = require.resolve('../backend/middleware/auth');
    delete require.cache[path];
    const previous = { ...process.env };
    process.env = { ...previous, ...env };
    const auth = require('../backend/middleware/auth');
    return { auth, restore: () => { process.env = previous; delete require.cache[path]; } };
}

test('session token verifies with configured username and secret', async () => {
    const { auth, restore } = loadAuth({ AUTH_MODE: 'session', AUTH_USERNAME: 'owner', AUTH_PASSWORD: 'pw', AUTH_SESSION_SECRET: crypto.randomBytes(32).toString('hex') });
    try {
        const token = await auth.createSession('owner', 1000);
        assert.equal((await auth.verifySession(token, 1001)).u, 'owner');
        assert.equal(await auth.verifySession(`${token}x`, 1001), null);
        assert.equal(await auth.verifySession(token, 31 * 24 * 60 * 60 * 1000), null);
    } finally { restore(); }
});

test('requireSession accepts a valid cookie and rejects anonymous requests', async () => {
    const { auth, restore } = loadAuth({ AUTH_MODE: 'session', AUTH_USERNAME: 'owner', AUTH_PASSWORD: 'pw', AUTH_SESSION_SECRET: 'secret' });
    try {
        const token = await auth.createSession('owner');
        const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
        let nextCalled = false;
        await auth.requireSession({ headers: { cookie: `bookmark_nav_session=${encodeURIComponent(token)}` } }, response, () => { nextCalled = true; });
        assert.equal(nextCalled, true);

        const anonymousResponse = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
        await auth.requireSession({ headers: {} }, anonymousResponse, () => {});
        assert.equal(anonymousResponse.statusCode, 401);
        assert.equal(anonymousResponse.body.code, 'AUTH_REQUIRED');
    } finally { restore(); }
});

test('session renewal revokes the previous token and logout invalidates the session', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const db = require('../backend/db');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bookmark-auth-'));
    const { auth, restore } = loadAuth({ AUTH_MODE: 'session', AUTH_USERNAME: 'owner', AUTH_PASSWORD: 'pw', AUTH_SESSION_SECRET: 'secret' });
    try {
        await db.initDatabase({ filePath: path.join(dir, 'bookmarks.db') });
        await db.createTables();

        const oldToken = await auth.createSession('owner', 1000);
        assert.equal((await auth.verifySession(oldToken, 1001)).u, 'owner');

        // 续期：同一 sid 换新 token，旧 token 立即失效
        const old = await auth.verifySession(oldToken, 1001);
        const renewedToken = await auth.createSession('owner', 2000, old.sid);
        assert.equal(await auth.verifySession(oldToken, 2001), null);
        assert.equal((await auth.verifySession(renewedToken, 2001)).u, 'owner');

        // logout：删除服务端记录后新 token 也失效（用真实时间，避免假时间导致 exp 已过）
        const liveToken = await auth.createSession('owner');
        assert.equal((await auth.verifySession(liveToken)).u, 'owner');
        await auth.revokeSession(liveToken);
        assert.equal(await auth.verifySession(liveToken), null);
    } finally {
        restore();
        db.closeDatabase();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
