const http = require("http");
const WebSocket = require("ws");

const PORT = process.env.PORT || 3000;
const server = http.createServer((req, res) => {
  if (req.url === "/" || req.url === "/health") {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("HANDBALL ROAD TO WORLD ONLINE SERVER");
  }
  res.writeHead(404);
  res.end("Not Found");
});

const wss = new WebSocket.Server({ server, maxPayload: 1024 * 1024 });
const rooms = new Map();

function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

function broadcast(room, data, except = null) {
  for (const client of room.clients) {
    if (client !== except) send(client, data);
  }
}

function makeCode() {
  let code;
  do {
    code = String(Math.floor(100000 + Math.random() * 900000));
  } while (rooms.has(code));
  return code;
}

function removeClient(ws) {
  const code = ws.roomCode;
  if (!code) return;

  const room = rooms.get(code);
  if (!room) return;

  room.clients.delete(ws);
  if (ws.role === "host") room.host = null;
  if (ws.role === "guest") room.guest = null;

  broadcast(room, {
    type: "PLAYER_DISCONNECTED",
    role: ws.role
  });

  if (room.clients.size === 0) rooms.delete(code);
  ws.roomCode = null;
}

wss.on("connection", (ws) => {
  ws.isAlive = true;
  ws.roomCode = null;
  ws.role = null;

  ws.on("pong", () => {
    ws.isAlive = true;
  });

  ws.on("message", (raw) => {
    let msg;

    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return send(ws, { type: "ERROR", message: "Invalid JSON" });
    }

    if (!msg || typeof msg.type !== "string") return;

    if (msg.type === "CREATE_ROOM") {
      if (ws.roomCode) removeClient(ws);

      const code = makeCode();
      const room = {
        code,
        host: ws,
        guest: null,
        clients: new Set([ws]),
        ready: { host: false, guest: false },
        started: false
      };

      rooms.set(code, room);
      ws.roomCode = code;
      ws.role = "host";

      return send(ws, {
        type: "ROOM_CREATED",
        code,
        role: "host"
      });
    }

    if (msg.type === "JOIN_ROOM") {
      const code = String(msg.code || "").trim();
      const room = rooms.get(code);

      if (!room) {
        return send(ws, {
          type: "ERROR",
          message: "ROOM_NOT_FOUND"
        });
      }

      if (room.guest) {
        return send(ws, {
          type: "ERROR",
          message: "ROOM_FULL"
        });
      }

      if (ws.roomCode) removeClient(ws);

      room.guest = ws;
      room.clients.add(ws);
      ws.roomCode = code;
      ws.role = "guest";

      send(ws, {
        type: "ROOM_JOINED",
        code,
        role: "guest"
      });

      broadcast(room, {
        type: "PLAYER_JOINED",
        role: "guest"
      }, ws);

      return;
    }

    const room = rooms.get(ws.roomCode);
    if (!room || !room.clients.has(ws)) {
      return send(ws, {
        type: "ERROR",
        message: "NOT_IN_ROOM"
      });
    }

    if (msg.type === "READY") {
      room.ready[ws.role] = !!msg.ready;

      broadcast(room, {
        type: "READY_UPDATE",
        ready: room.ready
      });

      if (
        room.host &&
        room.guest &&
        room.ready.host &&
        room.ready.guest &&
        !room.started
      ) {
        room.started = true;
        broadcast(room, {
          type: "MATCH_START"
        });
      }

      return;
    }

    if (msg.type === "TACTICS") {
      return broadcast(room, {
        type: "OPPONENT_TACTICS",
        role: ws.role,
        tactics: msg.tactics
      }, ws);
    }

    if (msg.type === "MATCH_STATE") {
      if (ws.role !== "host") {
        return send(ws, {
          type: "ERROR",
          message: "HOST_ONLY"
        });
      }

      return broadcast(room, {
        type: "MATCH_STATE",
        state: msg.state
      }, ws);
    }

    if (msg.type === "LEAVE_ROOM") {
      removeClient(ws);
      return send(ws, { type: "LEFT_ROOM" });
    }
  });

  ws.on("close", () => removeClient(ws));
  ws.on("error", () => removeClient(ws));
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }

    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

wss.on("close", () => clearInterval(heartbeat));

setInterval(() => {
  for (const [code, room] of rooms) {
    if (room.clients.size === 0) rooms.delete(code);
  }
}, 60000);

server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
