/**
 * 书签导航后端服务
 * Express + SQLite + Favicon 代理
 */

const express = require('express');
const cors = require('cors');
const compression = require('compression');
const path = require('path');
const fs = require('fs');
const db = require('./db');
const { registerAiRoutes } = require('./ai');
const { errorHandler } = require('./utils');
const bootstrapV2Module = require('./bootstrap-v2');
const { getReleaseInfo } = require('./release-info');
const offsiteBackup = require('./services/offsite-backup-service');
const { isSessionAuthEnabled, requireSession, registerAuthRoutes } = require('./middleware/auth');

const app = express();
const PORT = process.env.PORT || 3000;
app.set('etag', 'weak');

// ========================================
// gzip/brotli压缩（优先级最高）
// ========================================
app.use(compression({
    filter: (req, res) => {
        if (req.headers['x-no-compression']) {
            return false;
        }
        return compression.filter(req, res);
    },
    level: 6  // 压缩级别（0-9，6为平衡点）
}));

// ========================================
// 中间件
// ========================================
const corsOptions = {
    origin: (origin, callback) => {
        const allowed = String(process.env.CORS_ORIGIN || '').trim();
        if (!allowed) return callback(null, true); // 兼容模式
        const origins = allowed.split(',').map(o => o.trim()).filter(Boolean);
        if (!origin || origins.includes(origin)) return callback(null, true);
        callback(new Error('CORS 不允许该来源'));
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400
};
app.use(cors(corsOptions));
app.use((req, res, next) => {
    const isDataImport = req.path === '/api/data' || req.path === '/api/data/browser-import';
    // 数据导入/WebDAV 同步可能包含 base64 图标，需要更大上限；与 shared/services/data.js 的校验阈值对齐。
    const limit = req.path.startsWith('/api/webdav') || isDataImport ? '12mb' : (req.path === '/api/ai' ? '64kb' : '2mb');
    express.json({ limit })(req, res, next);
});

// 内置单用户登录：认证接口公开，其余 API 在会话模式下必须携带 HttpOnly Cookie。
registerAuthRoutes(app);
app.use('/api', (req, res, next) => {
    if (req.method === 'OPTIONS') return next();
    if (req.path.startsWith('/auth')) return next();
    if (req.path === '/health' && req.method === 'GET') return next();
    return requireSession(req, res, next);
});
app.use((req, res, next) => {
    if (req.method === 'GET' && req.path.startsWith('/api/')) {
        if (isSessionAuthEnabled()) {
            res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
            return next();
        }
        // 动态数据不缓存
        const noStorePaths = [
            '/api/todos',
            '/api/bootstrap-v2',
            '/api/categories',
            '/api/config'
        ];
        const isDynamic = noStorePaths.some(p => req.path.startsWith(p));
        
        if (isDynamic) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
        } else {
            res.setHeader('Cache-Control', 'public, max-age=10, stale-while-revalidate=30');
        }
    }
    next();
});

// 静态文件服务：优先使用构建产物（dist/），开发模式使用源文件（frontend/）
const distPath = path.join(__dirname, '..', 'dist');
const frontendPath = path.join(__dirname, '..', 'frontend');
const staticRoot = fs.existsSync(distPath) ? distPath : frontendPath;

app.use(express.static(staticRoot, {
    setHeaders: (res, filePath) => {
        const fileName = path.basename(filePath);
        if (path.basename(filePath) === 'service-worker.js') {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
        } else if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
        } else if (filePath.includes(`${path.sep}assets${path.sep}`) && /-[A-Za-z0-9_-]{8,}\.(?:css|js)$/.test(fileName)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (filePath.match(/\.(css|js)$/)) {
            res.setHeader('Cache-Control', 'public, max-age=3600');
        } else {
            res.setHeader('Cache-Control', 'public, max-age=86400');
        }
    }
}));

// ========================================
// AI（可选功能，不影响现有功能）
// ========================================
registerAiRoutes(app, db, {
    onDataChanged: () => bootstrapV2Module.clearBootstrapCache?.()
});

// ========================================
// Bootstrap 聚合端点（减少首屏请求数量）
// ========================================
bootstrapV2Module(app, db);

// 写入操作后自动清除缓存中间件
app.use((req, res, next) => {
    const writeMethods = ['POST', 'PUT', 'DELETE'];
    if (writeMethods.includes(req.method)) {
        const affectedPaths = [
            '/api/categories',
            '/api/engines',
            '/api/config',
            '/api/todos',
            '/api/data'
        ];
        
        const isAffected = affectedPaths.some(p => req.path.startsWith(p));
        if (isAffected) {
            res.on('finish', () => {
                if (res.statusCode < 400) {
                    try {
                        if (typeof bootstrapV2Module.clearBootstrapCache === 'function') {
                            bootstrapV2Module.clearBootstrapCache();
                        }
                    } catch (e) {
                        console.warn('[Bootstrap-v2] Failed to clear cache:', e.message);
                    }
                }
            });
        }
    }
    next();
});

// ========================================
// 健康检查端点（用于 Docker HEALTHCHECK 等）
// ========================================
app.get('/api/health', async (req, res) => {
    try {
        // 简单检查数据库可用性
        await db.queryOne('SELECT 1 as ok');
        const database = db.getRuntimeInfo();
        res.json({
            success: true,
            status: 'healthy',
            release: getReleaseInfo(),
            database,
            uptime: Math.floor(process.uptime()),
            timestamp: new Date().toISOString()
        });
    } catch (e) {
        res.status(503).json({
            success: false,
            status: 'unhealthy',
            error: e.message
        });
    }
});

// ========================================
// 模块化路由
// ========================================
const routes = require('./routes')(db, {
    bookmarks: {
        onDataChanged: () => bootstrapV2Module.clearBootstrapCache?.(),
        onVisitRecorded: (id, visit) => bootstrapV2Module.updateCachedBookmarkVisit?.(id, visit)
    },
    health: { getOffsiteStatus: () => offsiteBackup.getStatus() },
    backup: { service: offsiteBackup }
});

// 主路由（新路径）
app.use('/api/categories', routes.categories);
app.use('/api/bookmarks', routes.bookmarks);
app.use('/api/engines', routes.engines);
app.use('/api', routes.iconUnified);  // 统一图标服务（包含 /proxy-icon 路由）
app.use('/api/metadata', routes.metadata);
app.use('/api/config', routes.config);
app.use('/api/webdav', routes.webdav);
app.use('/api/data', routes.data);
app.use('/api/todos', routes.todos);
app.use('/api/suggest', routes.suggest);
app.use('/api/health', routes.health);
app.use('/api/backup', routes.backup);

// API 未命中时返回 JSON 404，避免被 SPA fallback 兜成首页 HTML
app.use('/api', (req, res) => {
    res.status(404).json({
        success: false,
        error: '接口不存在'
    });
});

// ========================================
// 初始化默认数据
// ========================================
async function initDefaultData() {
    const catCount = await db.queryOne('SELECT COUNT(*) as count FROM categories');
    if (catCount?.count > 0) return;

    console.log('📦 初始化默认数据...');

    const defaultCategories = [
        { id: 'cat_search', name: '搜索引擎', icon: '🔍' },
        { id: 'cat_dev', name: '开发工具', icon: '💻' },
        { id: 'cat_video', name: '视频娱乐', icon: '📺' },
        { id: 'cat_ai', name: 'AI 工具', icon: '🤖' },
    ];

    const defaultBookmarks = [
        { category_id: 'cat_search', name: 'Google', url: 'https://www.google.com', description: '全球最大的搜索引擎', icon: '🌐' },
        { category_id: 'cat_search', name: '百度', url: 'https://www.baidu.com', description: '中文搜索引擎', icon: '🔎' },
        { category_id: 'cat_dev', name: 'GitHub', url: 'https://github.com', description: '代码托管平台', icon: '🐙' },
        { category_id: 'cat_dev', name: 'Stack Overflow', url: 'https://stackoverflow.com', description: '程序员问答社区', icon: '📚' },
        { category_id: 'cat_video', name: 'YouTube', url: 'https://www.youtube.com', description: '全球视频平台', icon: '▶️' },
        { category_id: 'cat_video', name: '哔哩哔哩', url: 'https://www.bilibili.com', description: '年轻人的视频社区', icon: '📺' },
        { category_id: 'cat_ai', name: 'ChatGPT', url: 'https://chat.openai.com', description: 'OpenAI 智能对话', icon: '💬' },
        { category_id: 'cat_ai', name: 'Claude', url: 'https://claude.ai', description: 'Anthropic AI 助手', icon: '🧠' },
    ];

    const defaultEngines = [
        { id: 'eng_google', name: 'Google', icon: '🌐', url: 'https://www.google.com/search?q=' },
        { id: 'eng_baidu', name: '百度', icon: '🔎', url: 'https://www.baidu.com/s?wd=' },
        { id: 'eng_bing', name: 'Bing', icon: '🔷', url: 'https://www.bing.com/search?q=' },
    ];

    for (let i = 0; i < defaultCategories.length; i++) {
        const c = defaultCategories[i];
        await db.execute('INSERT INTO categories (id, name, icon, sort_order) VALUES (?, ?, ?, ?)', [c.id, c.name, c.icon, i]);
    }

    for (let i = 0; i < defaultBookmarks.length; i++) {
        const b = defaultBookmarks[i];
        await db.execute('INSERT INTO bookmarks (id, category_id, name, url, description, icon) VALUES (?, ?, ?, ?, ?, ?)',
            [`bm_default_${i}`, b.category_id, b.name, b.url, b.description, b.icon]);
    }

    for (let i = 0; i < defaultEngines.length; i++) {
        const e = defaultEngines[i];
        await db.execute('INSERT INTO search_engines (id, name, icon, url, sort_order) VALUES (?, ?, ?, ?, ?)',
            [e.id, e.name, e.icon, e.url, i]);
    }

    console.log('✅ 默认数据初始化完成');
}

// ========================================
// 统一错误处理（必须在所有路由之后）
// ========================================
app.use(errorHandler);

// 前端路由（SPA fallback）
app.get('*', (req, res) => {
    const indexPath = fs.existsSync(distPath)
        ? path.join(distPath, 'index.html')
        : path.join(frontendPath, 'index.html');
    res.sendFile(indexPath);
});

// ========================================
// 启动环境变量校验
// ========================================
function validateEnv() {
    const warnings = [];

    if (isSessionAuthEnabled()) {
        if (!String(process.env.AUTH_PASSWORD || '')) warnings.push('AUTH_MODE=session 但 AUTH_PASSWORD 未配置');
        if (!String(process.env.AUTH_SESSION_SECRET || process.env.ADMIN_TOKEN || '')) warnings.push('AUTH_MODE=session 但 AUTH_SESSION_SECRET 未配置');
        if (String(process.env.AUTH_COOKIE_SECURE || '').toLowerCase() === 'true' && String(process.env.NODE_ENV || '').toLowerCase() !== 'production') {
            warnings.push('AUTH_COOKIE_SECURE=true 需要通过 HTTPS 访问，否则浏览器不会发送会话 Cookie');
        }
    }

    // AI 配置校验
    if (String(process.env.AI_ENABLED || '').toLowerCase() === 'true') {
        if (!process.env.OPENAI_API_KEY) {
            warnings.push('AI 已启用但 OPENAI_API_KEY 未配置');
        }
    }

    // PORT 校验
    const port = parseInt(process.env.PORT, 10);
    if (process.env.PORT && (!Number.isFinite(port) || port < 1 || port > 65535)) {
        warnings.push(`PORT "${process.env.PORT}" 无效，必须为 1-65535 的整数`);
    }

    if (warnings.length > 0) {
        console.warn('⚠️ 环境变量校验警告:');
        warnings.forEach(w => console.warn(`   - ${w}`));
    }
}

// 启动服务器
async function start() {
    try {
        validateEnv();
        await db.initDatabase();
        await db.createTables();
        await initDefaultData();

        if (String(process.env.DB_DAILY_BACKUP_ENABLED || 'true').toLowerCase() !== 'false') {
            const runDailyBackup = async () => {
                try {
                    const result = await db.createDailyBackupIfDue();
                    const action = result.skipped ? '已存在' : '已创建';
                    console.log(`🗄️ 每日数据库备份${action}: ${result.filePath}`);
                } catch (error) {
                    console.error('❌ 每日数据库备份失败:', error.message);
                }
            };
            await runDailyBackup();
            const dailyBackupTimer = setInterval(runDailyBackup, 6 * 60 * 60 * 1000);
            dailyBackupTimer.unref();
        }

        if (offsiteBackup.getConfig().enabled) {
            const runOffsiteBackup = async () => {
                await offsiteBackup.run({ db });
            };
            void runOffsiteBackup();
            const offsiteBackupTimer = setInterval(runOffsiteBackup, 24 * 60 * 60 * 1000);
            offsiteBackupTimer.unref();
        }

        app.listen(PORT, () => {
            console.log(`🚀 书签导航服务已启动: http://localhost:${PORT}`);
            console.log(`📦 数据库: SQLite (WAL 模式)`);
        });
    } catch (err) {
        console.error('❌ 启动失败:', err.message);
        process.exit(1);
    }
}

start();
