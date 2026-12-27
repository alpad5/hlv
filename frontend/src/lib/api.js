// In dev, VITE_API_BASE is unset and Vite proxies /api/* → localhost:3000.
// In production, VITE_API_BASE = "https://backend-production-fa211.up.railway.app"
// and we call the backend directly (no /api prefix needed).
const API_BASE = import.meta.env.VITE_API_BASE ?? '';

// Build a full URL for HTTP endpoints.
// Dev:  url('/threads') → '/api/threads'  (Vite proxy strips /api)
// Prod: url('/threads') → 'https://backend.../threads'
function url(path) {
  return API_BASE ? `${API_BASE}${path}` : `/api${path}`;
}

// Build the WebSocket URL, deriving wss:// from the API base when set.
function wsUrl() {
  if (API_BASE) {
    return `${API_BASE.replace(/^https/, 'wss').replace(/^http/, 'ws')}/ws`;
  }
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${location.host}/ws`;
}

export async function postThread(content, lat, lng, noise_sigma) {
  const res = await fetch(url('/threads'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, lat, lng, noise_sigma })
  });
  if (!res.ok) throw new Error('Failed to post');
  return res.json();
}

export async function getFeed(lat, lng, radius_km) {
  const res = await fetch(url(`/feed?lat=${lat}&lng=${lng}&radius_km=${radius_km}`));
  if (!res.ok) throw new Error('Failed to fetch feed');
  return res.json();
}

export async function postComment(threadId, content) {
  const res = await fetch(url(`/threads/${threadId}/comments`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content })
  });
  if (!res.ok) throw new Error('Failed to post comment');
  return res.json();
}

export async function getComments(threadId) {
  const res = await fetch(url(`/threads/${threadId}/comments`));
  if (!res.ok) throw new Error('Failed to fetch comments');
  return res.json();
}

// Keep a live connection to the server for as long as the page is open. Phones
// and flaky networks drop connections without warning, so whenever that happens
// we dial again, and tell the page each time we get through so it can fetch
// whatever it missed in the meantime.
export function connectLive(getArea, onEvent, onConnect) {
  let ws = null;
  let retryTimer = null;
  let retryDelay = 1000; // ms; doubles after each failure, capped at 30s

  // Tell the server which area we want to hear about.
  function sendArea() {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(getArea()));
  }

  // Drop the current socket without triggering its own retry.
  function discard() {
    clearTimeout(retryTimer);
    if (!ws) return;
    ws.onopen = ws.onmessage = ws.onclose = null;
    ws.close();
    ws = null;
  }

  // Open a fresh connection, replacing any existing one.
  function reconnect() {
    discard();
    ws = new WebSocket(wsUrl());

    ws.onopen = () => {
      retryDelay = 1000;
      sendArea();
      onConnect();
    };

    ws.onmessage = (e) => {
      try {
        onEvent(JSON.parse(e.data));
      } catch {}
    };

    // Fires for both clean closes and errors, including a failed first attempt.
    ws.onclose = () => {
      retryTimer = setTimeout(reconnect, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30_000);
    };
  }

  reconnect();
  return { sendArea, reconnect, close: discard };
}
