// Signaling + control relay — one Durable Object per session id.
//
// Two independent things share a session:
//   • WebRTC Output — forwards small JSON blobs (offer / answer / ice) between
//     the player page and its listener pages; the audio itself flows
//     peer-to-peer and never passes through here.
//   • Remote Control — forwards tiny JSON commands from a remote page to the
//     player, and state pushes back the other way. These genuinely relay
//     (no P2P), but the payloads are a few KB at most.
//
// Uses the WebSocket Hibernation API so an idle session costs nothing.
//
// Deliberately generic: it knows nothing about the app beyond the "player",
// "listener" and "remote" roles.

const MAX_LISTENERS = 16;
const MAX_REMOTES   = 8;
const MAX_MSG_CHARS = 64 * 1024;
const FORWARDABLE = ["offer", "answer", "ice"];
const ROLES = ["player", "listener", "remote"];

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
    const asked = url.searchParams.get("role");
    const role = ROLES.includes(asked) ? asked : "listener";
    const id = crypto.randomUUID().slice(0, 8);

    if (role === "player") {
      // One player per session — a reconnecting player replaces the old socket.
      for (const ws of this.ctx.getWebSockets("player")) {
        try { ws.close(4000, "replaced"); } catch (_e) {}
      }
    } else {
      const cap = role === "remote" ? MAX_REMOTES : MAX_LISTENERS;
      if (this.ctx.getWebSockets(role).length >= cap) return this.#full();
    }

    const pair = new WebSocketPair();
    // Tags let us route by role or by peer id after hibernation.
    this.ctx.acceptWebSocket(pair[1], [role, id]);
    pair[1].serializeAttachment({ role, id });

    if (role === "player") {
      // Tell the (re)connecting player who is already waiting, so it can offer
      // audio to listeners and hand a fresh snapshot to remotes.
      for (const tag of ["listener", "remote"]) {
        for (const ws of this.ctx.getWebSockets(tag)) {
          const peer = ws.deserializeAttachment();
          if (peer) this.#send(pair[1], { t: "join", id: peer.id, role: peer.role });
        }
      }
    } else {
      for (const ws of this.ctx.getWebSockets("player")) {
        this.#send(ws, { t: "join", id, role });
      }
    }

    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  // Complete the handshake, then close with a code the page can read — a
  // rejected upgrade (an HTTP 429) is invisible to browser JS and would leave
  // the client retrying at full speed forever.
  #full() {
    const pair = new WebSocketPair();
    pair[1].accept();
    pair[1].close(4001, "session full");
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  webSocketMessage(ws, message) {
    if (typeof message !== "string" || message.length > MAX_MSG_CHARS) return;
    let msg;
    try { msg = JSON.parse(message); } catch (_e) { return; }
    if (!msg) return;
    const from = ws.deserializeAttachment();
    if (!from) return;

    // ── Remote Control channel ─────────────────────────────────────────────
    // Routed by role rather than peer id: a remote never learns which socket
    // the player is on, and the player broadcasts state with to:'*'.
    if (msg.t === "rc") {
      if (from.role !== "remote") return;
      for (const peer of this.ctx.getWebSockets("player")) {
        this.#send(peer, { t: "rc", from: from.id, d: msg.d });
      }
      return;
    }
    if (msg.t === "rcs") {
      if (from.role !== "player") return;
      let targets;
      if (msg.to === "*") targets = this.ctx.getWebSockets("remote");
      else if (typeof msg.to === "string" && !ROLES.includes(msg.to)) targets = this.ctx.getWebSockets(msg.to);
      else return;
      for (const peer of targets) {
        // A peer-id tag could name a listener or the player; only remotes may
        // receive control state.
        let att = null;
        try { att = peer.deserializeAttachment(); } catch (_e) {}
        if (att?.role === "remote") this.#send(peer, { t: "rcs", d: msg.d });
      }
      return;
    }

    // ── WebRTC signaling ───────────────────────────────────────────────────
    if (!FORWARDABLE.includes(msg.t) || typeof msg.to !== "string") return;
    // Peer ids only — the role names are also tags, and allowing them would
    // let one client broadcast crafted signaling to a whole role group.
    if (ROLES.includes(msg.to)) return;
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
    const others = peer.role === "player"
      ? [...this.ctx.getWebSockets("listener"), ...this.ctx.getWebSockets("remote")]
      : this.ctx.getWebSockets("player");
    for (const other of others) {
      this.#send(other, { t: "leave", id: peer.id, role: peer.role });
    }
  }

  #send(ws, obj) {
    try { ws.send(JSON.stringify(obj)); } catch (_e) {}
  }
}
