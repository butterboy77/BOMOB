import { mount } from 'svelte';
import { registerSW } from 'virtual:pwa-register';
import './app.css';
import App from './App.svelte';

registerSW({ immediate: true });

// Report unexpected errors to the bridge so they show up in `docker logs`.
let reported = 0;
function report(message: string, stack?: string) {
  if (++reported > 20) return; // don't flood the logs from one broken page
  const body = JSON.stringify({ message, stack: stack?.slice(0, 2000), url: location.href, ua: navigator.userAgent });
  navigator.sendBeacon?.('/api/client-log', new Blob([body], { type: 'application/json' })) ||
    fetch('/api/client-log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => undefined);
}
window.addEventListener('error', (e) => report(e.message || 'Script error', e.error?.stack));
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason as { message?: string; stack?: string } | undefined;
  report(`Unhandled promise rejection: ${r?.message ?? String(e.reason)}`, r?.stack);
});

export default mount(App, { target: document.getElementById('app')! });
