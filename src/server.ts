import express from "express";
import http from "http";
import { Server } from "socket.io";
import cors from "cors";

interface Player {
  id: string;
  username: string;
}

interface Room {
  id: string;
  name: string;
  players: Map<string, Player>;
  hostId: string;
  password: string | undefined;
}

const rooms = new Map<string, Room>();
const socketToRoom = new Map<string, string>();

const CODE_LENGTH = 4;

function generateRoomCode(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let code: string;
  do {
    code = "";
    for (let i = 0; i < CODE_LENGTH; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
  } while (rooms.has(code));
  return code;
}

function getRoomInfo(room: Room) {
  return {
    id: room.id,
    name: room.name,
    players: Array.from(room.players.values()),
    hostId: room.hostId,
    hasPassword: !!room.password,
  };
}

const app = express();

app.use(cors());

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "*",
  },
});

io.on("connection", (socket) => {
  console.log("user connected:", socket.id);

  socket.on("createRoom", (username: string, roomName?: string, password?: string) => {
    const roomId = generateRoomCode();
    const player: Player = { id: socket.id, username };

    const room: Room = {
      id: roomId,
      name: roomName || `Sala de ${username}`,
      players: new Map([[socket.id, player]]),
      hostId: socket.id,
      password: password || undefined,
    };

    rooms.set(roomId, room);
    socketToRoom.set(socket.id, roomId);
    socket.join(roomId);

    console.log(`room ${roomId} created by ${username} (${socket.id})`);

    socket.emit("roomCreated", getRoomInfo(room));
  });

  socket.on("joinRoom", (roomId: string, username: string, password?: string) => {
    const room = rooms.get(roomId);

    if (!room) {
      socket.emit("error", `Sala "${roomId}" no encontrada`);
      return;
    }

    if (room.password && !password) {
      socket.emit("error", "Esta sala requiere contraseña");
      return;
    }

    if (room.password && room.password !== password) {
      socket.emit("error", "Contraseña incorrecta");
      return;
    }

    const alreadyInRoom = room.players.get(socket.id);
    if (alreadyInRoom) {
      socket.emit("roomJoined", getRoomInfo(room));
      return;
    }

    const usernameTaken = Array.from(room.players.values()).find(
      (p) => p.username.toLowerCase() === username.toLowerCase()
    );

    if (usernameTaken) {
      socket.emit("error", `El nombre "${username}" ya está en uso en esta sala`);
      return;
    }

    const player: Player = { id: socket.id, username };

    if (socketToRoom.has(socket.id)) {
      const prevRoomId = socketToRoom.get(socket.id)!;
      socket.leave(prevRoomId);
      const prevRoom = rooms.get(prevRoomId);
      if (prevRoom) {
        prevRoom.players.delete(socket.id);
        if (prevRoom.players.size === 0) {
          rooms.delete(prevRoomId);
          console.log(`room ${prevRoomId} deleted (empty)`);
        } else {
          io.to(prevRoomId).emit("playerLeft", socket.id);
        }
      }
    }

    room.players.set(socket.id, player);
    socketToRoom.set(socket.id, roomId);
    socket.join(roomId);

    console.log(`${username} (${socket.id}) joined room ${roomId}`);

    socket.emit("roomJoined", getRoomInfo(room));
    socket.to(roomId).emit("playerJoined", player);
  });

  socket.on("signal", ({ targetId, signal }) => {
    io.to(targetId).emit("signal", {
      senderId: socket.id,
      signal,
    });
  });

  socket.on("leaveRoom", () => {
    const roomId = socketToRoom.get(socket.id);
    if (!roomId) return;

    socket.leave(roomId);
    handleDisconnectCleanup(socket, roomId);
  });

  socket.on("getRoomStatus", () => {
    const roomId = socketToRoom.get(socket.id);
    if (!roomId) return;

    const room = rooms.get(roomId);
    if (!room) return;

    socket.emit("roomStatus", getRoomInfo(room));
  });

  socket.on("disconnect", () => {
    console.log("user disconnected:", socket.id);

    const roomId = socketToRoom.get(socket.id);
    if (!roomId) return;

    handleDisconnectCleanup(socket, roomId);
  });

  function handleDisconnectCleanup(socket: { id: string }, roomId: string) {
    const room = rooms.get(roomId);
    if (!room) {
      socketToRoom.delete(socket.id);
      return;
    }

    const wasHost = room.hostId === socket.id;

    room.players.delete(socket.id);
    socketToRoom.delete(socket.id);

    if (room.players.size === 0) {
      rooms.delete(roomId);
      console.log(`room ${roomId} deleted (empty)`);
      return;
    }

    io.to(roomId).emit("playerLeft", socket.id);

    if (wasHost) {
      const newHostId = room.players.keys().next().value;
      if (newHostId) {
        room.hostId = newHostId;
        io.to(roomId).emit("hostChanged", newHostId);
        console.log(`room ${roomId}: host migrated to ${newHostId}`);
      }
    }
  }
});

app.get("/", (_, res) => {
  res.json({ status: "signaling server running", rooms: rooms.size });
});

const PORT = process.env.PORT || 3001;

server.listen(PORT, () => {
  console.log(`server listening on ${PORT}`);
});
