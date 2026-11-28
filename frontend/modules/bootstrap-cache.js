/**
 * 首屏数据 IndexedDB 缓存。
 * 连接单例化，避免每次加载都打开新连接；缓存带过期时间，过期数据不会被当作有效回退。
 */
const DB_NAME = 'bookmark-nav-cache';
const STORE_NAME = 'bootstrap';
const KEY = 'latest';
const CACHE_MAX_AGE_MS = 60 * 60 * 1000; // 1 小时
const CACHE_MAX_BYTES = 8 * 1024 * 1024; // 超过 8MB 不写入

let dbPromise = null;

function openCache() {
    if (!('indexedDB' in globalThis)) return Promise.resolve(null);
    if (!dbPromise) {
        dbPromise = new Promise(resolve => {
            const request = indexedDB.open(DB_NAME, 1);
            request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => { dbPromise = null; resolve(null); };
            request.onblocked = () => { dbPromise = null; resolve(null); };
        });
    }
    return dbPromise;
}

export async function readBootstrapCache() {
    const db = await openCache();
    if (!db) return null;
    return new Promise(resolve => {
        const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(KEY);
        request.onsuccess = () => {
            const cached = request.result;
            if (!cached) return resolve(null);
            const age = Date.now() - new Date(cached.savedAt).getTime();
            if (!Number.isFinite(age) || age > CACHE_MAX_AGE_MS || age < -60 * 1000) return resolve(null);
            resolve(cached);
        };
        request.onerror = () => resolve(null);
    });
}

export async function writeBootstrapCache(data) {
    const serialized = JSON.stringify(data);
    if (serialized.length > CACHE_MAX_BYTES) return;
    const db = await openCache();
    if (!db) return;
    await new Promise(resolve => {
        const request = db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).put({ data, savedAt: new Date().toISOString() }, KEY);
        request.onsuccess = () => resolve();
        request.onerror = () => resolve();
    });
}

export async function clearBootstrapCache() {
    if (!('indexedDB' in globalThis)) return;
    dbPromise = null;
    await new Promise(resolve => {
        const request = indexedDB.deleteDatabase(DB_NAME);
        request.onsuccess = request.onerror = request.onblocked = () => resolve();
    });
}
