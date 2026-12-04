/**
 * 虚拟滚动模块 - 高性能大列表渲染
 * 仅渲染可见区域的书签卡片
 */

export class VirtualScroll {
    constructor(options) {
        this.container = options.container; // 滚动容器
        this.items = []; // 所有数据项
        this.renderItem = options.renderItem; // 渲染函数
        this.onRender = typeof options.onRender === 'function' ? options.onRender : null;
        this.itemHeight = options.itemHeight || 140; // 预估卡片高度
        this.bufferSize = options.bufferSize || 3; // 缓冲区大小（上下各渲染N行）
        this.columnsCount = options.columnsCount || 4; // 列数
        this.minCardWidth = options.minCardWidth || 168;
        this.rowGap = options.rowGap ?? 13.6;
        this.gridGapStyle = options.gridGap || '0.85rem';
        this.viewportHeightStyle = options.viewportHeight || 'min(72vh, 720px)'; // 内部滚动视口，避免 100% auto 高度撑满全量内容

        // 状态
        this.scrollTop = 0;
        this.viewportHeight = 0;
        this.totalHeight = 0;
        this.visibleStart = 0;
        this.visibleEnd = 0;
        this.renderStart = 0;
        this.renderEnd = 0;
        this.lastRenderStart = -1;
        this.lastRenderEnd = -1;
        this.lastColumnsCount = -1;
        this.dirty = true;

        // 滚动优化
        this.rafId = null;
        this.scrollTimeout = null;

        // 高度缓存（支持动态高度）
        this.itemHeights = new Map();
        this.measuredRows = new Set();
        this.rowPrefix = [0];

        // DOM 节点
        this.wrapper = null;
        this.content = null;

        this.init();
    }

    init() {
        // 创建虚拟滚动容器结构
        this.wrapper = document.createElement('div');
        this.wrapper.className = 'virtual-scroll-wrapper';
        this.wrapper.style.position = 'relative';
        this.wrapper.style.overflow = 'auto';
        this.wrapper.style.height = this.viewportHeightStyle;
        this.wrapper.style.maxHeight = this.viewportHeightStyle;

        this.content = document.createElement('div');
        this.content.className = 'virtual-scroll-content';
        this.content.style.position = 'relative';

        this.wrapper.appendChild(this.content);

        // 监听滚动
        this.wrapper.addEventListener('scroll', this.handleScroll.bind(this), { passive: true });

        // 监听窗口大小变化
        this.resizeObserver = new ResizeObserver(() => {
            this.updateViewport();
            this.render();
        });
        this.resizeObserver.observe(this.wrapper);
    }

    /**
     * 挂载到容器
     */
    mount(container) {
        if (container) {
            this.container = container;
        }
        if (this.container) {
            this.container.appendChild(this.wrapper);
            this.updateViewport();
        }
    }

    /**
     * 卸载
     */
    unmount() {
        if (this.rafId) {
            cancelAnimationFrame(this.rafId);
        }
        if (this.scrollTimeout) {
            clearTimeout(this.scrollTimeout);
        }
        if (this.resizeObserver) {
            this.resizeObserver.disconnect();
        }
        if (this.wrapper.parentNode) {
            this.wrapper.parentNode.removeChild(this.wrapper);
        }
    }

    /**
     * 更新数据
     */
    setItems(items) {
        this.items = items;
        this.itemHeights.clear();
        this.measuredRows.clear();
        this.dirty = true;
        this.updateTotalHeight();
        this.render();
    }

    /**
     * 更新列数（响应式）
     */
    setColumnsCount(count) {
        if (this.columnsCount !== count) {
            this.columnsCount = count;
            this.itemHeights.clear();
            this.measuredRows.clear();
            this.dirty = true;
            this.updateTotalHeight();
            this.render();
        }
    }

    /**
     * 更新视口信息
     */
    updateViewport() {
        this.viewportHeight = this.wrapper.clientHeight;
        this.scrollTop = this.wrapper.scrollTop;

        // 与 CSS repeat(auto-fill, minmax(...)) 对齐列数与间距，避免 50 条阈值前后突变
        const width = this.wrapper.clientWidth;
        const viewportWidth = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : width;
        const isMobile = viewportWidth <= 768;
        const isTinyMobile = viewportWidth <= 380;
        const gapPx = isTinyMobile ? 4 : (isMobile ? 8 : 13.6);
        const minCardWidth = isMobile ? 150 : this.minCardWidth;
        const cols = isTinyMobile
            ? 2
            : Math.max(1, Math.floor((width + gapPx) / (minCardWidth + gapPx)));
        this.rowGap = gapPx;
        this.gridGapStyle = isTinyMobile ? 'var(--spacing-xs, 0.25rem)' : (isMobile ? 'var(--spacing-sm, 0.5rem)' : '0.85rem');
        this.setColumnsCount(cols);
    }

    /**
     * 计算总高度
     */
    updateTotalHeight() {
        const rowCount = Math.ceil(this.items.length / this.columnsCount);
        this.rowPrefix = [0];
        for (let row = 0; row < rowCount; row++) {
            const rowHeight = this.measuredRows.has(row) ? this.getRowHeight(row) : this.itemHeight;
            this.rowPrefix.push(this.rowPrefix[row] + rowHeight);
        }
        this.totalHeight = this.rowPrefix[rowCount] || 0;
        this.content.style.height = `${this.totalHeight}px`;
    }

    findRowAtOffset(offset) {
        const target = Math.max(0, Number(offset) || 0);
        let low = 0;
        let high = Math.max(0, this.rowPrefix.length - 1);
        while (low < high) {
            const middle = Math.floor((low + high) / 2);
            if (this.rowPrefix[middle + 1] <= target) low = middle + 1;
            else high = middle;
        }
        return low;
    }

    /**
     * 获取行高度
     */
    getRowHeight(row) {
        // 检查该行是否有测量过的高度（补上 CSS Grid 行间距）
        const startIdx = row * this.columnsCount;
        const endIdx = Math.min(startIdx + this.columnsCount, this.items.length);

        let maxHeight = 0;
        for (let i = startIdx; i < endIdx; i++) {
            const height = this.itemHeights.get(i);
            if (height) {
                maxHeight = Math.max(maxHeight, height + this.rowGap);
            }
        }

        return maxHeight || this.itemHeight;
    }

    /**
     * 计算可见范围
     */
    calculateVisibleRange() {
        const rowCount = Math.ceil(this.items.length / this.columnsCount);

        const visibleStartRow = this.findRowAtOffset(this.scrollTop);
        const visibleEndRow = Math.min(rowCount, this.findRowAtOffset(this.scrollTop + this.viewportHeight) + 1);

        // 添加缓冲区
        const renderStartRow = Math.max(0, visibleStartRow - this.bufferSize);
        const renderEndRow = Math.min(rowCount, visibleEndRow + this.bufferSize);

        this.visibleStart = visibleStartRow * this.columnsCount;
        this.visibleEnd = visibleEndRow * this.columnsCount;
        this.renderStart = renderStartRow * this.columnsCount;
        this.renderEnd = Math.min(this.items.length, renderEndRow * this.columnsCount);
    }

    /**
     * 渲染内容
     */
    render() {
        if (!this.items.length) {
            this.content.innerHTML = '';
            this.lastRenderStart = -1;
            this.lastRenderEnd = -1;
            this.dirty = false;
            return;
        }

        this.calculateVisibleRange();

        const rangeUnchanged = !this.dirty
            && this.renderStart === this.lastRenderStart
            && this.renderEnd === this.lastRenderEnd
            && this.columnsCount === this.lastColumnsCount;
        if (rangeUnchanged) {
            return;
        }

        this.dirty = false;
        this.lastRenderStart = this.renderStart;
        this.lastRenderEnd = this.renderEnd;
        this.lastColumnsCount = this.columnsCount;

        // 计算渲染起始位置的 top 偏移
        const startRow = Math.floor(this.renderStart / this.columnsCount);
        const offsetTop = this.rowPrefix[startRow] || 0;

        // 创建容器
        const fragment = document.createDocumentFragment();
        const grid = document.createElement('div');
        grid.className = 'bookmarks-grid virtual-grid';
        grid.style.position = 'absolute';
        grid.style.top = `${offsetTop}px`;
        grid.style.left = '0';
        grid.style.right = '0';
        grid.style.display = 'grid';
        grid.style.gridTemplateColumns = `repeat(${this.columnsCount}, 1fr)`;
        grid.style.gap = this.gridGapStyle;

        // 渲染可见项
        for (let i = this.renderStart; i < this.renderEnd; i++) {
            const item = this.items[i];
            if (!item) continue;

            const element = this.renderItem(item, i);
            if (element) {
                grid.appendChild(element);
            }
        }

        fragment.appendChild(grid);

        // 更新 DOM
        this.content.innerHTML = '';
        this.content.appendChild(fragment);
        this.onRender?.(grid);

        // 测量实际高度
        requestAnimationFrame(() => {
            this.measureItems();
        });
    }

    /**
     * 测量已渲染项的实际高度
     */
    measureItems() {
        const cards = this.content.querySelectorAll('.bookmark-card');
        let needsUpdate = false;

        cards.forEach((card, idx) => {
            const itemIndex = this.renderStart + idx;
            const row = Math.floor(itemIndex / this.columnsCount);

            if (!this.measuredRows.has(row)) {
                const height = card.offsetHeight;
                const oldHeight = this.itemHeights.get(itemIndex);

                if (!oldHeight || Math.abs(height - oldHeight) > 1) {
                    this.itemHeights.set(itemIndex, height);
                    needsUpdate = true;
                }

                // 标记该行为已测量
                if (idx % this.columnsCount === this.columnsCount - 1 || itemIndex === this.items.length - 1) {
                    this.measuredRows.add(row);
                }
            }
        });

        // 如果高度有变化，重新计算总高度
        if (needsUpdate) {
            this.updateTotalHeight();
        }
    }

    /**
     * 处理滚动事件
     */
    handleScroll() {
        // 防抖 + RAF 优化
        if (this.scrollTimeout) {
            clearTimeout(this.scrollTimeout);
        }

        this.scrollTimeout = setTimeout(() => {
            if (this.rafId) {
                cancelAnimationFrame(this.rafId);
            }

            this.rafId = requestAnimationFrame(() => {
                this.updateViewport();
                this.render();
                this.rafId = null;
            });
        }, 16); // ~60fps
    }

    /**
     * 滚动到指定位置
     */
    scrollToIndex(index, behavior = 'smooth') {
        const row = Math.floor(index / this.columnsCount);
        const offsetTop = this.rowPrefix[row] || 0;

        this.wrapper.scrollTo({
            top: offsetTop,
            behavior: behavior
        });
    }

    /**
     * 滚动到顶部
     */
    scrollToTop(behavior = 'smooth') {
        this.wrapper.scrollTo({
            top: 0,
            behavior: behavior
        });
    }

    /**
     * 获取滚动位置
     */
    getScrollPosition() {
        return {
            scrollTop: this.wrapper.scrollTop,
            scrollHeight: this.wrapper.scrollHeight,
            clientHeight: this.wrapper.clientHeight
        };
    }

    /**
     * 恢复滚动位置
     */
    restoreScrollPosition(scrollTop) {
        this.wrapper.scrollTop = scrollTop;
    }
}

/**
 * 创建虚拟滚动实例（工厂函数）
 */
export function createVirtualScroll(options) {
    return new VirtualScroll(options);
}
