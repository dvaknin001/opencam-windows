// Small pieces every room uses: making elements, toasts, menus, questions and times.

export const api = window.opencam;

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);

export function toast(text, { bad = false, action, seconds = 5 } = {}) {
  const t = h('div', { class: `toast glass-strong${bad ? ' bad' : ''}` }, h('span', { class: 'grow' }, text));
  if (action) t.append(h('button', { class: 'pill small', onclick: () => { action.run(); t.remove(); } }, action.label));
  $('#toasts').append(t);
  setTimeout(() => t.remove(), seconds * 1000);
  return t;
}

export const fail = (e) => toast(e?.message ?? String(e), { bad: true, seconds: 8 });

/** A question with buttons. Resolves to the label clicked, or null. */
export function ask(title, text, buttons = ['OK'], { danger } = {}) {
  return new Promise((resolve) => {
    const close = (v) => { m.remove(); resolve(v); };
    const m = h('div', { id: 'modal', onclick: (e) => { if (e.target === m) close(null); } },
      h('div', { class: 'box glass-strong' },
        h('h2', {}, title),
        text ? h('div', { class: 'quiet' }, text) : null,
        h('div', { class: 'acts' }, buttons.map((b, i) => h('button', {
          class: `pill${i === buttons.length - 1 ? (danger ? ' danger' : ' primary') : ''}`, onclick: () => close(b),
        }, b)))));
    document.body.append(m);
    m.querySelector('.acts .pill:last-child')?.focus();
  });
}

/** A box to write in. Resolves to the text, or null. */
export function prompt(title, value = '', { multiline = false, placeholder = '', ok = 'Save' } = {}) {
  return new Promise((resolve) => {
    const field = multiline ? h('textarea', { class: 'kit-field', placeholder }) : h('input', { class: 'kit-field', placeholder });
    field.value = value;
    const close = (v) => { m.remove(); resolve(v); };
    field.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') close(null);
      if (e.key === 'Enter' && (!multiline || e.ctrlKey)) close(field.value);
    });
    const m = h('div', { id: 'modal' },
      h('div', { class: 'box glass-strong' }, h('h2', {}, title), field,
        h('div', { class: 'acts' }, h('button', { class: 'pill', onclick: () => close(null) }, 'Cancel'), h('button', { class: 'pill primary', onclick: () => close(field.value) }, ok))));
    document.body.append(m);
    field.focus();
  });
}

/** A right-click menu. `items` are {label, run, danger} or 'line'. */
export function menu(x, y, items) {
  document.querySelector('.menu')?.remove();
  const m = h('div', { class: 'menu glass-strong' }, items.map((it) => (it === 'line' ? h('hr') : h('button', {
    class: it.danger ? 'danger' : '', disabled: it.disabled, onclick: () => { m.remove(); it.run(); },
  }, it.label))));
  document.body.append(m);
  const r = m.getBoundingClientRect();
  m.style.left = `${Math.min(x, innerWidth - r.width - 8)}px`;
  m.style.top = `${Math.min(y, innerHeight - r.height - 8)}px`;
  setTimeout(() => addEventListener('mousedown', function off(e) { if (!m.contains(e.target)) { m.remove(); removeEventListener('mousedown', off); } }), 0);
}

export function clock(s, tenths = false) {
  s = Math.max(0, s || 0);
  const m = Math.floor(s / 60), sec = Math.floor(s % 60);
  const base = `${m}:${String(sec).padStart(2, '0')}`;
  return tenths ? `${base}.${Math.floor((s % 1) * 10)}` : base;
}

export function when(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** Whether a key press belongs to a field being typed in. */
export const typing = (e) => {
  const t = e.target;
  return t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t?.isContentEditable || !!document.querySelector('#modal');
};

export const icon = {
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4.5" width="4" height="15" rx="1"/><rect x="14" y="4.5" width="4" height="15" rx="1"/></svg>',
  mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  micOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M4 4l16 16"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 5l-7 7 7 7"/></svg>',
};
