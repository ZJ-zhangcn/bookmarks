/**
 * 网页搜索吸顶布局：分类标题与滚动定位复用实际栏高。
 */
export function initWebSearchSticky(container) {
    const page = container?.closest('.container');
    if (!page) return;
    const searchInput = container.querySelector?.('#webSearchInput');
    const fullPlaceholder = searchInput?.getAttribute?.('placeholder') || '输入关键词搜索或网址直达...';

    const update = () => {
        const rect = container.getBoundingClientRect();
        const style = getComputedStyle(container);
        const top = parseFloat(style.top) || 0;
        const gap = parseFloat(style.marginBottom) || 0;
        const offset = rect.height > 0 ? Math.ceil(rect.height + top + gap) : 0;
        const isStuck = rect.height > 0 && rect.top <= top + 1;
        page.style.setProperty('--web-search-offset', `${offset}px`);
        container.classList.toggle('is-stuck', isStuck);
        if (searchInput) {
            const isNarrow = typeof window !== 'undefined' && Number(window.innerWidth) > 0 && window.innerWidth <= 640;
            searchInput.placeholder = (isNarrow && isStuck) ? '搜索或网址...' : fullPlaceholder;
        }
    };

    update();
    if ('ResizeObserver' in window) {
        const observer = new ResizeObserver(update);
        observer.observe(container);
    }
    window.addEventListener('resize', update, { passive: true });
    window.addEventListener('scroll', update, { passive: true });
}
