// The page talks to the service with fetch. Here the service is a worker in the same tab, not a server.
// It is a big download, so it only starts with the first question.
const next = document.getElementById('next');
const size = document.getElementById('size');
const waiting = new Map();
let worker;
let last = 0;

window.fetch = (path, init) =>
  new Promise((resolve) => {
    waiting.set(++last, resolve);
    worker ??= start();
    worker.postMessage({ id: last, path, init });
  });

function start() {
  const service = new Worker('worker.js', { type: 'module' });
  service.onmessage = ({ data: { id, status, body, progress, failed } }) => {
    if (failed) return stop(failed);
    if (progress) return show(progress);
    next.style.minWidth = '';
    size.hidden = true;
    waiting.get(id)(new Response(body, { status }));
    waiting.delete(id);
  };
  service.onerror = (event) => stop(event.message);
  show(0);
  return service;
}

function show(progress) {
  // The words get shorter. The button keeps its size until the service is there.
  next.style.minWidth = `${next.offsetWidth}px`;
  next.textContent =
    progress < 1 ? `Loading, ${Math.floor(progress * 100)}%` : 'Starting';
  next.style.setProperty('--loaded', progress);
}

// The page's own script did not load, or this browser is too old to read it.
addEventListener(
  'error',
  (event) => next.disabled && stop(event.message),
  true,
);

function stop(reason) {
  console.error(reason ?? 'The worker did not load.');
  next.hidden = size.hidden = true;
  document.getElementById('message').textContent =
    'The demo could not start. Reload the page, or try an up-to-date browser.';
  document.getElementById('message').className = '';
}
