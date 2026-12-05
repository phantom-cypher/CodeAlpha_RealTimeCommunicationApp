const { Server } = require('socket.io');
const { createAuthHelpers } = require('./middleware/auth');

function createSocketServer(httpServer, db) {
  const { resolveUserFromRequest } = createAuthHelpers(db);
  const io = new Server(httpServer, {
    cors: { origin: false },
    maxHttpBufferSize: 2e6,
  });

  /** @type {Map<string, Map<string, object>>} */
  const roomParticipants = new Map();
  /** @type {Map<string, Array<object>>} */
  const roomWhiteboardHistory = new Map();

  function getRoomMap(roomCode) {
    if (!roomParticipants.has(roomCode)) {
      roomParticipants.set(roomCode, new Map());
    }
    return roomParticipants.get(roomCode);
  }

  function leaveCurrentRoom(socket) {
    const roomCode = socket.data.roomCode;
    if (!roomCode) return;
    socket.leave(roomCode);
    const roomMap = roomParticipants.get(roomCode);
    if (roomMap) {
      roomMap.delete(socket.id);
      if (roomMap.size === 0) {
        roomParticipants.delete(roomCode);
      }
    }
    socket.to(roomCode).emit('room:peer-left', {
      socketId: socket.id,
      user: socket.data.user,
    });
    socket.data.roomCode = null;
  }

  io.use((socket, next) => {
    const user = resolveUserFromRequest(socket.request);
    if (!user) {
      return next(new Error('Authentication required'));
    }
    socket.data.user = user;
    return next();
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;

    socket.on('room:join', ({ roomCode, videoOn = true, audioOn = true } = {}) => {
      const code = String(roomCode || '').trim().toLowerCase();
      if (!code) return;

      if (socket.data.roomCode && socket.data.roomCode !== code) {
        leaveCurrentRoom(socket);
      }

      socket.join(code);
      socket.data.roomCode = code;

      const roomMap = getRoomMap(code);
      const existingPeers = Array.from(roomMap.values()).filter(
        (p) => p.socketId !== socket.id
      );

      const participant = {
        socketId: socket.id,
        userId: user.id,
        name: user.name,
        avatar_color: user.avatar_color,
        videoOn: Boolean(videoOn),
        audioOn: Boolean(audioOn),
        screenSharing: false,
      };
      roomMap.set(socket.id, participant);

      socket.emit('room:state', {
        roomCode: code,
        selfSocketId: socket.id,
        participants: existingPeers,
        whiteboardEvents: roomWhiteboardHistory.get(code) || [],
      });

      socket.to(code).emit('room:peer-joined', { participant });
    });

    socket.on('room:leave', () => {
      leaveCurrentRoom(socket);
    });

    socket.on('webrtc:offer', ({ targetSocketId, offer } = {}) => {
      if (!targetSocketId || !offer) return;
      io.to(targetSocketId).emit('webrtc:offer', {
        fromSocketId: socket.id,
        fromUser: user,
        offer,
      });
    });

    socket.on('webrtc:answer', ({ targetSocketId, answer } = {}) => {
      if (!targetSocketId || !answer) return;
      io.to(targetSocketId).emit('webrtc:answer', {
        fromSocketId: socket.id,
        answer,
      });
    });

    socket.on('webrtc:ice-candidate', ({ targetSocketId, candidate } = {}) => {
      if (!targetSocketId || !candidate) return;
      io.to(targetSocketId).emit('webrtc:ice-candidate', {
        fromSocketId: socket.id,
        candidate,
      });
    });

    socket.on('media:state', ({ videoOn, audioOn, screenSharing } = {}) => {
      const code = socket.data.roomCode;
      if (!code) return;
      const roomMap = roomParticipants.get(code);
      const current = roomMap?.get(socket.id);
      if (current) {
        current.videoOn = Boolean(videoOn);
        current.audioOn = Boolean(audioOn);
        current.screenSharing = Boolean(screenSharing);
      }
      socket.to(code).emit('room:peer-media', {
        socketId: socket.id,
        videoOn: Boolean(videoOn),
        audioOn: Boolean(audioOn),
        screenSharing: Boolean(screenSharing),
      });
    });

    // Server relays AES-256-GCM encrypted chat payloads blindly
    socket.on('room:encrypted-chat', ({ iv, ciphertext, sentAt } = {}) => {
      const code = socket.data.roomCode;
      if (!code || !iv || !ciphertext) return;
      io.to(code).emit('room:encrypted-chat', {
        fromSocketId: socket.id,
        fromUser: { id: user.id, name: user.name, avatar_color: user.avatar_color },
        iv,
        ciphertext,
        sentAt: sentAt || new Date().toISOString(),
      });
    });

    // Server relays AES-256-GCM encrypted whiteboard strokes blindly
    socket.on('room:encrypted-draw', ({ iv, ciphertext } = {}) => {
      const code = socket.data.roomCode;
      if (!code || !iv || !ciphertext) return;
      const evt = { fromSocketId: socket.id, iv, ciphertext };
      const history = roomWhiteboardHistory.get(code) || [];
      history.push(evt);
      if (history.length > 600) history.shift();
      roomWhiteboardHistory.set(code, history);
      socket.to(code).emit('room:encrypted-draw', evt);
    });

    socket.on('room:whiteboard-clear', () => {
      const code = socket.data.roomCode;
      if (!code) return;
      roomWhiteboardHistory.set(code, []);
      io.to(code).emit('room:whiteboard-cleared', { by: user.name });
    });

    socket.on('room:file-shared', ({ file } = {}) => {
      const code = socket.data.roomCode;
      if (!code || !file) return;
      socket.to(code).emit('room:file-shared', { file });
    });

    socket.on('disconnect', () => {
      leaveCurrentRoom(socket);
    });
  });

  return io;
}

module.exports = { createSocketServer };
