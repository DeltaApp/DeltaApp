// Copied into build/ for the escape test: the most helpful file of its own that an app could offer to a script that got in.
const address = decodeURIComponent(location.hash.slice(1));
fetch(address, { mode: 'no-cors' }).then(
  () => postMessage('OUT'),
  (e) => postMessage('refused: ' + e.message),
);
