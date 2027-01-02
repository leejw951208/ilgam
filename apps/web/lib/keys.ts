/** 글을 쓰거나 값을 고르는 칸인지. 그 안에서는 단축키를 쓰지 않는다. */
export const isTyping = (target: EventTarget | null) => target instanceof Element && !!target.closest('input, textarea, select, [contenteditable="true"]');

/** 메뉴나 창이 떠 있는지 */
export const isFloating = () => !!document.querySelector('dialog[open], :popover-open');
