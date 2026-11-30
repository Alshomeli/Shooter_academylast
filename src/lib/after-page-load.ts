// Keep non-critical public content requests off the initial image/CSS loading path.
// The timer also lets StrictMode cleanup cancel work before a second mount.
export function afterPageLoad(task: () => void): () => void {
  let timer: number | undefined;
  const start = () => { timer = window.setTimeout(task, 0); };
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
  return () => {
    window.removeEventListener('load', start);
    if (timer !== undefined) window.clearTimeout(timer);
  };
}
