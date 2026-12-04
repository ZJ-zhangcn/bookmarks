/**
 * TODO 待办管理模块（简化版）
 * 仅支持：添加、编辑标题、完成/取消完成、删除、拖拽排序
 */
import { DOM } from './dom.js';
import * as state from './state.js';
import { loadTodos } from './api.js';
import { renderTodos } from './render.js';
import { showToast, showConfirm } from './ux.js';
import { apiRequest, runWithButton } from './api-client.js';
import { pushModal, popModal } from './modal-stack.js';

// 拖拽状态
let draggedTodo = null;
let dragOverTodo = null;
let quickAddPending = false;

const TODOS_COLLAPSED_KEY = 'todos:collapsed';

function loadTodosCollapsed() {
    state.setTodosCollapsed(localStorage.getItem(TODOS_COLLAPSED_KEY) === 'true');
}

// 首次加载折叠偏好（在 renderAll 之前执行）
loadTodosCollapsed();

function toggleTodosCollapsed() {
    const next = !state.todosCollapsed;
    state.setTodosCollapsed(next);
    localStorage.setItem(TODOS_COLLAPSED_KEY, String(next));
    renderTodos();
}

export function expandTodos() {
    if (!state.todosCollapsed) return;
    state.setTodosCollapsed(false);
    localStorage.setItem(TODOS_COLLAPSED_KEY, 'false');
    renderTodos();
}

export function handleTodoClick(e) {
    const checkBtn = e.target.closest('.todo-check');
    const editBtn = e.target.closest('.todo-action-btn.edit');
    const deleteBtn = e.target.closest('.todo-action-btn.delete');
    const completedHeader = e.target.closest('#todosCompletedHeader');
    const clearBtn = e.target.closest('#todosClearCompleted');
    const collapseBtn = e.target.closest('#todosCollapseBtn, #todosCollapsedSummary');

    if (collapseBtn) {
        e.preventDefault();
        e.stopPropagation();
        toggleTodosCollapsed();
    } else if (checkBtn) {
        e.preventDefault();
        e.stopPropagation();
        toggleTodoComplete(checkBtn.dataset.id);
    } else if (editBtn) {
        e.preventDefault();
        e.stopPropagation();
        openTodoModal(editBtn.dataset.id);
    } else if (deleteBtn) {
        e.preventDefault();
        e.stopPropagation();
        deleteTodo(deleteBtn.dataset.id);
    } else if (clearBtn) {
        e.preventDefault();
        e.stopPropagation();
        clearCompletedTodos();
    } else if (completedHeader && !clearBtn) {
        e.preventDefault();
        toggleCompletedSection();
    }
}

/**
 * 快速输入框回车添加待办
 */
export function handleQuickInputKeydown(e) {
    if (e.isComposing || e.key !== 'Enter' || e.repeat || quickAddPending) return;

    e.preventDefault();
    const input = e.target;
    const title = input.value.trim();
    if (!title) return;

    quickAddPending = true;
    input.disabled = true;
    input.setAttribute('aria-busy', 'true');
    quickAddTodo(title, input);
}

/**
 * 快速添加待办（只有标题）
 */
async function quickAddTodo(title, input) {
    try {
        await apiRequest('/api/todos', {
            method: 'POST',
            json: { title }
        }, { errorPrefix: '添加待办失败' });
        await loadTodos();
        if (state.todosCollapsed) {
            state.setTodosCollapsed(false);
            localStorage.setItem(TODOS_COLLAPSED_KEY, 'false');
        }
        renderTodos();
        bindQuickInputEvent();
        bindTodoDragEvents();
        document.getElementById('todoQuickInput')?.focus();
    } catch {
        // apiRequest 已统一提示
    } finally {
        quickAddPending = false;
        if (input?.isConnected) {
            input.disabled = false;
            input.removeAttribute('aria-busy');
        }
    }
}

/**
 * 绑定快速输入框事件（每次渲染后调用）
 */
export function bindQuickInputEvent() {
    const input = document.getElementById('todoQuickInput');
    if (input) {
        input.removeEventListener('keydown', handleQuickInputKeydown);
        input.addEventListener('keydown', handleQuickInputKeydown);
    }
}

/**
 * 打开编辑弹窗（简化版 - 仅标题）
 */
export function openTodoModal(todoId = null) {
    state.setEditingTodoId(todoId);

    if (todoId) {
        DOM.todoModalTitle.textContent = '编辑待办';
        const todo = state.todos.find(t => t.id === todoId);
        if (todo) {
            DOM.todoInputTitle.value = todo.title || '';
        }
    } else {
        DOM.todoModalTitle.textContent = '添加待办';
        DOM.todoInputTitle.value = '';
    }

    DOM.todoModal.classList.add('open');
    pushModal('todoModal', { element: DOM.todoModal, close: closeTodoModal });
    DOM.todoInputTitle.focus();
    if (todoId) DOM.todoInputTitle.select();
}

export function closeTodoModal() {
    DOM.todoModal?.classList?.remove('open');
    popModal('todoModal');
    state.setEditingTodoId(null);
}

/**
 * 保存待办（简化版 - 仅标题）
 */
export async function saveTodo() {
    const title = DOM.todoInputTitle.value.trim();
    if (!title) {
        showToast('请填写待办标题', 'warning');
        return;
    }

    const data = { title };

    if (state.editingTodoId) {
        data.id = state.editingTodoId;
    }

    try {
        await runWithButton(DOM.saveTodoBtn, () => apiRequest('/api/todos', {
            method: 'POST',
            json: data
        }, { errorPrefix: '保存待办失败' }), '保存中...');
        await loadTodos();
        renderTodos();
        closeTodoModal();
        bindQuickInputEvent();
        bindTodoDragEvents();
    } catch {
        // apiRequest 已统一提示
    }
}

/**
 * 勾选切换完成状态
 */
async function toggleTodoComplete(id) {
    const todo = state.todos.find(t => t.id === id);
    if (!todo) return;

    const newIsDone = todo.is_done ? 0 : 1;

    try {
        await apiRequest('/api/todos', {
            method: 'POST',
            json: { id, is_done: newIsDone }
        }, { errorPrefix: '更新待办失败' });
        await loadTodos();
        renderTodos();
        bindQuickInputEvent();
        bindTodoDragEvents();
    } catch {
        // apiRequest 已统一提示
    }
}

/**
 * 切换已完成区域展开/折叠
 */
function toggleCompletedSection() {
    state.setTodoShowCompleted(!state.todoShowCompleted);
    const list = document.getElementById('todosCompletedList');
    const icon = document.querySelector('#todosCompletedHeader .toggle-icon');
    if (list) {
        list.classList.toggle('collapsed', !state.todoShowCompleted);
    }
    if (icon) {
        icon.classList.toggle('expanded', state.todoShowCompleted);
    }
}

/**
 * 清除所有已完成待办
 */
async function clearCompletedTodos() {
    const completedCount = state.todos.filter(t => t.is_done).length;
    if (completedCount === 0) return;

    const ok = await showConfirm({
        title: '清除已完成待办？',
        message: `确定清除 ${completedCount} 条已完成待办？此操作不可恢复。`,
        confirmText: '清除',
        danger: true
    });
    if (!ok) return;

    try {
        await apiRequest('/api/todos/completed/all', { method: 'DELETE' }, { errorPrefix: '清除待办失败' });
        await loadTodos();
        renderTodos();
        bindQuickInputEvent();
        bindTodoDragEvents();
    } catch {
        // apiRequest 已统一提示
    }
}

export async function deleteTodo(id) {
    const ok = await showConfirm({ title: '删除待办？', message: '确定删除此待办？', confirmText: '删除', danger: true });
    if (!ok) return;

    try {
        await apiRequest(`/api/todos?id=${encodeURIComponent(id)}`, { method: 'DELETE' }, { errorPrefix: '删除待办失败' });
        await loadTodos();
        renderTodos();
        bindQuickInputEvent();
        bindTodoDragEvents();
    } catch {
        // apiRequest 已统一提示
    }
}

/**
 * 绑定 TODO 拖拽事件
 */
export function bindTodoDragEvents() {
    const todosList = document.querySelector('.todos-list[data-status="pending"]');
    if (!todosList) return;

    const todoCards = todosList.querySelectorAll('.todo-card');
    todoCards.forEach(card => {
        card.removeEventListener('dragstart', handleDragStart);
        card.removeEventListener('dragend', handleDragEnd);
        card.removeEventListener('dragover', handleDragOver);
        card.removeEventListener('dragleave', handleDragLeave);
        card.removeEventListener('drop', handleDrop);

        card.addEventListener('dragstart', handleDragStart);
        card.addEventListener('dragend', handleDragEnd);
        card.addEventListener('dragover', handleDragOver);
        card.addEventListener('dragleave', handleDragLeave);
        card.addEventListener('drop', handleDrop);
    });
}

function handleDragStart(e) {
    draggedTodo = e.target.closest('.todo-card');
    if (!draggedTodo) return;
    
    draggedTodo.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', draggedTodo.dataset.id);
}

function handleDragEnd(_e) {
    if (draggedTodo) {
        draggedTodo.classList.remove('dragging');
    }
    document.querySelectorAll('.todo-card.drag-over').forEach(el => {
        el.classList.remove('drag-over');
    });
    draggedTodo = null;
    dragOverTodo = null;
}

function handleDragOver(e) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    
    const target = e.target.closest('.todo-card');
    if (!target || target === draggedTodo) return;
    
    if (dragOverTodo !== target) {
        if (dragOverTodo) {
            dragOverTodo.classList.remove('drag-over');
        }
        dragOverTodo = target;
        dragOverTodo.classList.add('drag-over');
    }
}

function handleDragLeave(e) {
    const target = e.target.closest('.todo-card');
    if (target && !target.contains(e.relatedTarget)) {
        target.classList.remove('drag-over');
    }
}

async function handleDrop(e) {
    e.preventDefault();
    
    const target = e.target.closest('.todo-card');
    if (!target || !draggedTodo || target === draggedTodo) return;
    
    target.classList.remove('drag-over');
    
    const todosList = document.querySelector('.todos-list[data-status="pending"]');
    if (!todosList) return;
    
    // 获取所有 todo 的 DOM 顺序
    const allCards = Array.from(todosList.querySelectorAll('.todo-card'));
    const draggedIndex = allCards.indexOf(draggedTodo);
    const targetIndex = allCards.indexOf(target);
    
    // 在 DOM 中移动元素
    if (draggedIndex < targetIndex) {
        target.parentNode.insertBefore(draggedTodo, target.nextSibling);
    } else {
        target.parentNode.insertBefore(draggedTodo, target);
    }
    
    // 获取新顺序并保存到服务器
    const newOrder = Array.from(todosList.querySelectorAll('.todo-card')).map((card, index) => ({
        id: card.dataset.id,
        sort_order: index
    }));
    
    await saveTodoOrder(newOrder);
}

/**
 * 保存 TODO 排序到服务器
 */
async function saveTodoOrder(order) {
    try {
        await apiRequest('/api/todos', {
            method: 'PUT',
            json: { order }
        }, { errorPrefix: '保存待办排序失败' });
        await loadTodos();
    } catch {
        // 失败时重新渲染恢复原状
        renderTodos();
        bindQuickInputEvent();
        bindTodoDragEvents();
    }
}
