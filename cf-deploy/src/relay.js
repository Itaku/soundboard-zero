// Signaling relay for WebRTC Output — one Durable Object per session id.
//
// It only forwards small JSON blobs (offer / answer / ICE candidates) between
// the player page and its listener pages; the audio itself flows peer-to-peer
// and never passes through here. Uses the WebSocket Hibernation API so an idle
// session costs nothing.
//
// Deliberately generic: it knows nothing about the app beyond "player" and
// "listener" roles.

const MAX_LISTENERS = 16;
const MAX_MSG_CHARS = 64 * 1024;
const FORWARDABLE = ["offer", "answer", "ice"];

export class Relay {
  constructor(state, env) {
    this.ctx = state;
    // Answer heartbeats without waking (or billing) the object.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }

    const url = new URL(request.url);
    const role = url.searchParams.get("role") === "player" ? "player" : "listener";
    const id = crypto.randomUUID().slice(0, 8);

    if (role === "player") {
      // One player per session — a reconnecting player replaces the old socket.
      for (const ws of this.ctx.getWebSockets("player")) {
        try { ws.close(4000, "replaced"); } catch (_e) {}
      }
    } else if (this.ctx.getWebSockets("listener").length >= MAX_LISTENERS) {
      // Complete the handshake, then close with a code the page can read — a
      // rejected upgrade (an HTTP 429) is invisible to browser JS and would
      // leave the listener retrying at full speed forever.
      const full = new WebSocketPair();
      full[1].accept();
      full[1].close(4001, "session full");
      return new Response(null, { status: 101, webSocket: full[0] });
    }

    const pair = new WebSocketPair();
    // Tags let us route by role or by peer id after hibernation.
    this.ctx.acceptWebSocket(pair[1], [role, id]);
    pair[1].serializeAttachment({ role, id });

    if (role === "player") {
      // Tell the (re)connecting player about listeners already waiting, so it
      // sends each of them a fresh offer.
      for (const ws of this.ctx.getWebSockets("listener")) {
        const peer = ws.deserializeAttachment();
        if (peer) this.#send(pair[1], { t: "join", id: peer.id });
      }
    } else {
      for (const ws of this.ctx.getWebSockets("player")) {
        this.#send(ws, { t: "join", id });
      }
    }

    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  webSocketMessage(ws, message) {
    if (typeof message !== "string" || message.length > MAX_MSG_CHARS) return;
    let msg;
    try { msg = JSON.parse(message); } catch (_e) { return; }
    if (!msg || !FORWARDABLE.includes(msg.t) || typeof msg.to !== "string") return;
    // Peer ids only — the role names are also tags, and allowing them would
    // let one client broadcast crafted signaling to a whole role group.
    if (msg.to === "player" || msg.to === "listener") return;
    const from = ws.deserializeAttachment();
    if (!from) return;
    for (const peer of this.ctx.getWebSockets(msg.to)) {
      this.#send(peer, { t: msg.t, from: from.id, d: msg.d });
    }
  }

  webSocketClose(ws)  { this.#dropped(ws); }
  webSocketError(ws)  { this.#dropped(ws); }

  #dropped(ws) {
    let peer = null;
    try { peer = ws.deserializeAttachment(); } catch (_e) {}
    if (!peer) return;
    // Tell the other side. Listeners keep their audio (it is P2P) — this only
    // reports signaling presence.
    const others = this.ctx.getWebSockets(peer.role === "player" ? "listener" : "player");
    for (const other of others) {
      this.#send(other, { t: "leave", id: peer.id, role: peer.role });
    }
  }

  #send(ws, obj) {
    try { ws.send(JSON.stringify(obj)); } catch (_e) {}
  }
}
