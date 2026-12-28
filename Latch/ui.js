export const $ = id => document.getElementById(id);

const paths = {
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
  chevron: 'M9 6l6 6-6 6',
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  back: 'M20 12H4m7-7-7 7 7 7',
  plus: 'M12 4v16M4 12h16',
  lock: 'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2ZM7 10V7a5 5 0 0 1 10 0v3M12 14v3',
  unlock: 'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2ZM7 10V7a5 5 0 0 1 10-1M12 14v3',
  shield: 'M12 2 3.5 5v6c0 5 4 9 8.5 11 4.5-2 8.5-6 8.5-11V5ZM8 12l3 3 5-6',
  eye: 'M2 12Q12-4 22 12 12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  hidden: 'M3 3l18 18M9 5q7-2 13 7l-3 4M5 8l-3 4q6 9 14 6M10 10q-2 5 4 4',
  file: 'M5 2h10l5 5v15H5zM14 2v6h6M9 12h7M9 16h5',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2q-8 10 0 20 8-10 0-20',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  settings: 'M4 6h3m4 0h9M4 18h9m4 0h3M4 12h10m4 0h2M11 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  exit: 'M10 3H4v18h6M9 12h12m-5-5 5 5-5 5'
};

export function formatMinutes(minutes) {
  if (minutes % 60 === 0) return minutes / 60 + (minutes === 60 ? ' hour' : ' hours');
  return minutes + (minutes === 1 ? ' minute' : ' minutes');
}

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}
document.querySelectorAll('[data-icon]').forEach(el => el.replaceWith(icon(el.dataset.icon)));

export function pinFields(container, fields) {
  $(container).replaceChildren();
  for (const [id, text, placeholder] of fields) {
    const label = document.createElement('label');
    label.textContent = text;
    label.htmlFor = id;
    const field = document.createElement('div');
    field.className = 'field';
    const input = document.createElement('input');
    Object.assign(input, {
      id, type: 'password', inputMode: 'numeric', required: true, minLength: 4,
      maxLength: 12, pattern: '[0-9]{4,12}', autocomplete: 'off', placeholder
    });
    input.oninput = () => {
      input.value = input.value.replace(/[^0-9]/g, '');
      feedback('');
    };
    const reveal = document.createElement('button');
    reveal.type = 'button';
    reveal.className = 'icon';
    function show(visible) {
      input.type = visible ? 'text' : 'password';
      reveal.setAttribute('aria-label', visible ? 'Hide PIN' : 'Show PIN');
      reveal.replaceChildren(icon(visible ? 'hidden' : 'eye'));
    }
    show(false);
    reveal.onclick = () => show(input.type === 'password');
    field.append(input, reveal);
    $(container).append(label, field);
  }
}

export function feedback(text, success = false) {
  $('feedback').textContent = text;
  $('feedback').className = success ? 'success' : '';
  $('feedback').hidden = !text;
}

export async function send(action, data = {}) {
  const response = await chrome.runtime.sendMessage({ action, ...data });
  if (response.error) throw Error(response.error);
  return response;
}

export async function run(task) {
  if (document.body.hasAttribute('aria-busy')) return;
  document.body.setAttribute('aria-busy', 'true');
  feedback('');
  try {
    await task();
  } catch (error) {
    feedback(error.message);
  } finally {
    document.body.removeAttribute('aria-busy');
  }
}
