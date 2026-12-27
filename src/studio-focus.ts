// RN Web modals own Escape until keyup. Leave editable controls and OS shortcuts alone.
export function studioEscape(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented || e.repeat || e.isComposing ||
      e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
  if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.matches('input,textarea,select'))) return false;
  return !document.querySelector('[aria-modal="true"], [role="dialog"], [role="alertdialog"], dialog[open]');
}

export function focusEscapeLayer(state: {
  modal: boolean; menu: boolean; results: boolean; chat: boolean; inspector: boolean; panorama: boolean;
}) {
  if (state.modal) return 'modal';
  if (state.menu) return 'menu';
  if (state.results) return 'results';
  if (state.chat) return 'chat';
  if (state.inspector) return 'inspector';
  if (state.panorama) return 'panorama';
  return 'focus';
}
