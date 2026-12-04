/**
 * 统一模态框栈管理：维护滚动锁计数、栈顶 Escape 关闭与焦点恢复。
 */
const modalStack = [];

function updateBodyScrollLock() {
    if (typeof document === 'undefined' || !document.body?.style) return;
    document.body.style.overflow = modalStack.length > 0 ? 'hidden' : '';
}

export function pushModal(id, { element = null, close = null } = {}) {
    if (!id) return;
    const existingIndex = modalStack.findIndex(entry => entry.id === id);
    const previousFocus = existingIndex >= 0
        ? modalStack[existingIndex].previousFocus
        : (typeof document !== 'undefined' ? document.activeElement : null);
    if (existingIndex >= 0) {
        modalStack.splice(existingIndex, 1);
    }
    modalStack.push({ id, element, close, previousFocus });
    element?.setAttribute?.('aria-hidden', 'false');
    updateBodyScrollLock();
}

export function popModal(id, { restoreFocus = true } = {}) {
    if (!id) return;
    const index = modalStack.findIndex(entry => entry.id === id);
    if (index === -1) return;
    const [entry] = modalStack.splice(index, 1);
    entry.element?.setAttribute?.('aria-hidden', 'true');
    updateBodyScrollLock();
    if (restoreFocus && modalStack.length === 0) {
        const target = entry.previousFocus;
        if (target && target.isConnected !== false && typeof target.focus === 'function') {
            target.focus();
        }
    }
}

export function closeTopModal() {
    const top = modalStack[modalStack.length - 1];
    if (!top) return false;
    if (typeof top.close === 'function') {
        top.close();
    } else {
        top.element?.classList?.remove?.('open');
        popModal(top.id);
    }
    return true;
}

export function closeAllModalsInStack() {
    while (modalStack.length > 0) {
        const before = modalStack.length;
        closeTopModal();
        if (modalStack.length >= before) {
            modalStack.pop();
        }
    }
    updateBodyScrollLock();
}

export function getOpenModalCount() {
    return modalStack.length;
}
