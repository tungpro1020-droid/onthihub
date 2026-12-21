import { icon } from './icons.js';
import { escapeHtml } from './math.js';

export function showToast(message, type = 'info', duration = 3400) {
  const root = document.getElementById('toast-root');
  if (!root) return;

  const iconName =
    type === 'success' ? 'checkCircle' :
    type === 'error' ? 'alert' :
    type === 'warning' ? 'alert' : 'info';

  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `${icon(iconName, 18)}<span>${escapeHtml(message)}</span>`;
  root.appendChild(el);

  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    el.style.transition = 'all 220ms ease';
    setTimeout(() => el.remove(), 240);
  }, duration);
}

export function openModal({ title, bodyHtml, footerHtml = '', wide = false, onMount = null }) {
  const root = document.getElementById('modal-root');
  if (!root) return () => {};

  root.innerHTML = `
    <div class="modal-backdrop" data-modal-close></div>
    <div class="modal-dialog ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3 class="modal-title">${escapeHtml(title)}</h3>
        <button class="btn-icon" data-modal-close aria-label="Đóng">${icon('x', 18)}</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
    </div>
  `;
  root.classList.add('open');
  root.setAttribute('aria-hidden', 'false');

  const close = () => {
    root.classList.remove('open');
    root.setAttribute('aria-hidden', 'true');
    root.innerHTML = '';
  };

  root.querySelectorAll('[data-modal-close]').forEach((btn) => {
    btn.addEventListener('click', close);
  });

  const escHandler = (e) => {
    if (e.key === 'Escape') {
      close();
      document.removeEventListener('keydown', escHandler);
    }
  };
  document.addEventListener('keydown', escHandler);

  if (typeof onMount === 'function') {
    onMount(root, close);
  }
  return close;
}

export function confirmDialog({ title = 'Xác nhận', message = '', bodyHtml = '', confirmText = 'Đồng ý', danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val, close) => {
      if (settled) return;
      settled = true;
      close();
      resolve(val);
    };
    const close = openModal({
      title,
      bodyHtml: bodyHtml || `<p style="margin:0;color:var(--text-secondary);line-height:1.6;">${escapeHtml(message)}</p>`,
      footerHtml: `
        <button class="btn btn-secondary" data-cancel>Hủy</button>
        <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-confirm>${escapeHtml(confirmText)}</button>
      `,
      onMount: (root, closeFn) => {
        root.querySelector('[data-cancel]')?.addEventListener('click', () => finish(false, closeFn));
        root.querySelector('[data-confirm]')?.addEventListener('click', () => finish(true, closeFn));
        root.querySelectorAll('[data-modal-close]').forEach((el) => {
          el.addEventListener('click', () => {
            if (!settled) {
              settled = true;
              resolve(false);
            }
          });
        });
      },
    });
    void close;
  });
}
