// The page talks to the service with fetch. Here the service is a worker in the same tab, not a server.
const worker = new Worker('worker.js', { type: 'module' });
const waiting = new Map();
let last = 0;

window.fetch = (path, init) =>
  new Promise((resolve) => {
    waiting.set(++last, resolve);
    worker.postMessage({ id: last, path, init });
  });

worker.onmessage = ({ data: { id, status, body, failed } }) => {
  if (failed) return stop(failed);
  waiting.get(id)(new Response(body, { status }));
  waiting.delete(id);
};
worker.onerror = (event) => stop(event.message);
// The page's own script did not load, or this browser is too old to read it.
addEventListener(
  'error',
  (event) => document.getElementById('who').length || stop(event.message),
  true,
);

function stop(reason) {
  console.error(reason ?? 'The worker did not load.');
  document.getElementById('ours-note').textContent =
    'The demo could not start. It needs an up-to-date browser. The code link above shows how to run it on your own computer.';
}
