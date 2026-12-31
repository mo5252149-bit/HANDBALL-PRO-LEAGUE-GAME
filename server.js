
const http = require("http");
const WebSocket = require("ws");

const PORT = process.env.PORT || 3000;

const server = http.createServer((req, res) => {
  if (req.url === "/") {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("HANDBALL ROAD TO WORLD ONLINE SERVER");
    return;
  }

  res.writeHead(404);
  res.end("Not Found");
});

const wss = new WebSocket.Server({
  server,
  maxPayload: 16 * 1024
});

const rooms = new Map();

function createRoomCode() {
  let code;

  do {
    code = String(Math.floor(100000 + Math.random() * 900000));
  } while (rooms.has(code));

  return code;
}

function send(ws, type, data = {}) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type, ...data }));
  }
}

function broadcast(room, type, data = {}) {
  room.players.forEach(player => {
    send(player.ws, type, data);
  });
}

function getPlayerRoom(ws) {
  if (!ws.roomCode) return null;
  return rooms.get(ws.roomCode) || null;
}

function removePlayer(ws) {
  const room = getPlayerRoom(ws);
  if (!room) return;

  room.players = room.players.filter(player => player.ws !== ws);

  if (room.players.length === 0) {
    rooms.delete(ws.roomCode);
  } else {
    broadcast(room, "PLAYER_DISCONNECTED", {
      message: "相手の監督が切断しました。"
    });
  }

  ws.roomCode = null;
}

function handleMessage(ws, message) {
  let data;

  try {
    data = JSON.parse(message.toString());
  } catch {
    send(ws, "ERROR", { message: "メッセージ形式が正しくありません。" });
    return;
  }

  if (!data || typeof data.type !== "string") {
    send(ws, "ERROR", { message: "不正なリクエストです。" });
    return;
  }

  // ルーム作成
  if (data.type === "CREATE_ROOM") {
    if (ws.roomCode) {
      send(ws, "ERROR", { message: "すでにルームに参加しています。" });
      return;
    }

    const code = createRoomCode();

    const room = {
      code,
      players: [
        {
          ws,
          role: "host",
          ready: false
        }
      ],
      started: false,
      tactics: {}
    };

    rooms.set(code, room);
    ws.roomCode = code;

    send(ws, "ROOM_CREATED", {
      roomCode: code,
      role: "host"
    });

    return;
  }

  // ルーム参加
  if (data.type === "JOIN_ROOM") {
    if (ws.roomCode) {
      send(ws, "ERROR", { message: "すでにルームに参加しています。" });
      return;
    }

    const code = String(data.roomCode || "");
    const room = rooms.get(code);

    if (!room) {
      send(ws, "ERROR", { message: "ルームが見つかりません。" });
      return;
    }

    if (room.players.length >= 2) {
      send(ws, "ERROR", { message: "このルームは満員です。" });
      return;
    }

    if (room.started) {
      send(ws, "ERROR", { message: "この試合はすでに開始されています。" });
      return;
    }

    const player = {
      ws,
      role: "guest",
      ready: false
    };

    room.players.push(player);
    ws.roomCode = code;

    send(ws, "ROOM_JOINED", {
      roomCode: code,
      role: "guest"
    });

    broadcast(room, "PLAYER_JOINED", {
      playerCount: room.players.length
    });

    return;
  }

  const room = getPlayerRoom(ws);

  if (!room) {
    send(ws, "ERROR", { message: "先にルームへ参加してください。" });
    return;
  }

  const player = room.players.find(p => p.ws === ws);

  if (!player) return;

  // 準備完了
  if (data.type === "READY") {
    if (room.started) return;

    player.ready = true;

    broadcast(room, "READY_STATUS", {
      players: room.players.map(p => ({
        role: p.role,
        ready: p.ready
      }))
    });

    if (
      room.players.length === 2 &&
      room.players.every(p => p.ready)
    ) {
      room.started = true;

      broadcast(room, "MATCH_START", {
        message: "オンライン対戦を開始します。"
      });
    }

    return;
  }

  // 監督の戦術変更
  if (data.type === "TACTICS_UPDATE") {
    if (!room.started) {
      send(ws, "ERROR", { message: "試合開始前は戦術を同期できません。" });
      return;
    }

    const allowed = [
      "attackFormation",
      "defenseFormation",
      "attackTempo",
      "defenseIntensity"
    ];

    const tactics = {};

    for (const key of allowed) {
      if (
        data.tactics &&
        typeof data.tactics[key] === "string" &&
        data.tactics[key].length <= 30
      ) {
        tactics[key] = data.tactics[key];
      }
    }

    room.tactics[player.role] = {
      ...room.tactics[player.role],
      ...tactics
    };

    room.players.forEach(other => {
      if (other.ws !== ws) {
        send(other.ws, "OPPONENT_TACTICS_UPDATE", {
          role: player.role,
          tactics
        });
      }
    });

    return;
  }

  // ルーム退出
  if (data.type === "LEAVE_ROOM") {
    removePlayer(ws);
    send(ws, "ROOM_LEFT");
    return;
  }

  send(ws, "ERROR", { message: "未対応の操作です。" });
}

wss.on("connection", ws => {
  ws.roomCode = null;

  send(ws, "CONNECTED", {
    message: "オンラインサーバーに接続しました。"
  });

  ws.on("message", message => {
    handleMessage(ws, message);
  });

  ws.on("close", () => {
    removePlayer(ws);
  });

  ws.on("error", () => {
    removePlayer(ws);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(
    `HANDBALL ROAD TO WORLD server running on port ${PORT}`
  );
});
