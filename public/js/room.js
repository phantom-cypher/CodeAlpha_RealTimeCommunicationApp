import { apiFetch, escapeHtml, formatBytes, getInitials, showToast } from './api.js';
import {
  decryptBytes,
  decryptJson,
  deriveRoomKey,
  encryptBytes,
  encryptJson,
} from './crypto.js';
import { createWhiteboardController } from './whiteboard.js';

const ICE_CONFIG = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

const state = {
  user: null,
  rooms: [],
  activeRoomCode: null,
  passphrase: '',
  cryptoKey: null,
  socket: null,
  localStream: null,
  screenStream: null,
  videoOn: true,
  audioOn: true,
  screenSharing: false,
  peers: new Map(), // socketId -> { pc, participant, stream }
  stageTab: 'video', // 'video' | 'whiteboard'
  sidebarTab: 'chat', // 'chat' | 'files'
  messages: [],
  files: [],
  lastCipherPreview: '',
  whiteboard: null,
};

function renderTopbar() {
  const right = document.getElementById('topbar-right');
  right.innerHTML = `
    ${
      state.activeRoomCode
        ? `<span class="e2ee-pill" title="Messages, whiteboard strokes, and files are encrypted client-side using AES-256-GCM">AES-256-GCM E2EE + DTLS</span>`
        : ''
    }
    <div class="avatar" style="background:${escapeHtml(state.user.avatar_color)}">
      ${escapeHtml(getInitials(state.user.name))}
    </div>
    <span style="font-size:0.88rem;font-weight:600;">${escapeHtml(state.user.name)}</span>
    <button class="btn btn-outline btn-sm" id="logout-btn" type="button">Sign out</button>
  `;

  document.getElementById('logout-btn').addEventListener('click', async () => {
    await leaveRoom();
    await apiFetch('/api/auth/logout', { method: 'POST' });
    window.location.href = '/auth.html';
  });
}

async function renderLobby() {
  const { rooms } = await apiFetch('/api/rooms');
  state.rooms = rooms;

  const urlParams = new URLSearchParams(window.location.search);
  const prefillRoom = urlParams.get('room') || 'design-sync';
  const prefillPass = window.location.hash.startsWith('#pass=')
    ? decodeURIComponent(window.location.hash.slice(6))
    : 'pulsemeet-shared-key';

  const root = document.getElementById('app-root');
  root.innerHTML = `
    <div class="lobby-wrap">
      <section class="card" style="display:grid;gap:1rem;align-content:start;">
        <div>
          <h1 style="margin:0 0 0.35rem;font-size:1.5rem;">Join Encrypted Meeting</h1>
          <p style="margin:0;color:var(--ink-muted);font-size:0.9rem;">
            Multi-user WebRTC video &amp; screen sharing with Socket.IO signaling, shared whiteboard, and AES-256-GCM client-side encryption.
          </p>
        </div>

        <form id="join-room-form" style="display:grid;gap:0.85rem;">
          <div class="field">
            <label for="join-room-code">Room Code</label>
            <input class="input" id="join-room-code" required value="${escapeHtml(prefillRoom)}" placeholder="design-sync" />
          </div>
          <div class="field">
            <label for="join-passphrase">E2EE Room Passphrase (shared only with participants)</label>
            <input class="input" id="join-passphrase" required value="${escapeHtml(prefillPass)}" placeholder="Enter shared passphrase" />
          </div>
          <button class="btn btn-primary" type="submit">Enter Room with Video / Audio</button>
        </form>

        <div style="border-top:1px solid var(--border);padding-top:1rem;">
          <h3 style="margin:0 0 0.65rem;font-size:0.98rem;">Create New Room</h3>
          <form id="create-room-form" style="display:flex;gap:0.5rem;">
            <input class="input" id="new-room-name" required minlength="2" placeholder="Sprint Review Room" />
            <button class="btn btn-outline" type="submit">Create</button>
          </form>
        </div>
      </section>

      <section class="card" style="display:grid;gap:0.85rem;align-content:start;">
        <h2 style="margin:0;font-size:1.15rem;">Available Rooms</h2>
        ${rooms
          .map(
            (r) => `
          <div class="room-row">
            <div>
              <strong>${escapeHtml(r.name)}</strong>
              <div style="font-size:0.8rem;color:var(--ink-muted);">
                Code: <code>${escapeHtml(r.code)}</code> &bull; Host: ${escapeHtml(r.creator_name)}
              </div>
            </div>
            <button class="btn btn-primary btn-sm quick-join-btn" data-code="${escapeHtml(r.code)}" type="button">
              Join
            </button>
          </div>
        `
          )
          .join('')}
      </section>
    </div>
  `;

  document.getElementById('join-room-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = document.getElementById('join-room-code').value.trim().toLowerCase();
    const pass = document.getElementById('join-passphrase').value;
    if (!code || !pass) return;
    await enterRoom(code, pass);
  });

  document.getElementById('create-room-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('new-room-name').value.trim();
    try {
      const { room } = await apiFetch('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      showToast(`Created room "${room.name}"`);
      document.getElementById('join-room-code').value = room.code;
      await renderLobby();
      document.getElementById('join-room-code').value = room.code;
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  root.querySelectorAll('.quick-join-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const pass = document.getElementById('join-passphrase').value || 'pulsemeet-shared-key';
      await enterRoom(btn.dataset.code, pass);
    });
  });
}

async function acquireLocalMedia() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    state.videoOn = false;
    state.audioOn = false;
    return null;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    state.videoOn = true;
    state.audioOn = true;
    return stream;
  } catch {
    try {
      const audioOnly = await navigator.mediaDevices.getUserMedia({ video: false, audio: true });
      state.videoOn = false;
      state.audioOn = true;
      return audioOnly;
    } catch {
      state.videoOn = false;
      state.audioOn = false;
      showToast('No camera/mic available — joined in listen & collaborate mode');
      return null;
    }
  }
}

function renderVideoGrid() {
  const grid = document.getElementById('video-grid');
  if (!grid) return;

  const tiles = [];

  // Local tile
  tiles.push({
    key: 'local',
    name: `${state.user.name} (You)`,
    color: state.user.avatar_color,
    stream: state.screenSharing ? state.screenStream : state.localStream,
    hasVideo: state.screenSharing || state.videoOn,
    audioOn: state.audioOn,
    screenSharing: state.screenSharing,
    muted: true,
    mirror: !state.screenSharing,
  });

  for (const [socketId, peer] of state.peers.entries()) {
    const p = peer.participant;
    tiles.push({
      key: socketId,
      name: p.name,
      color: p.avatar_color,
      stream: peer.stream,
      hasVideo: p.videoOn || p.screenSharing,
      audioOn: p.audioOn,
      screenSharing: p.screenSharing,
      muted: false,
      mirror: false,
    });
  }

  grid.innerHTML = tiles
    .map(
      (t) => `
      <div class="video-tile ${t.mirror ? 'mirror' : ''}" data-tile="${escapeHtml(t.key)}">
        ${
          t.stream && t.hasVideo
            ? `<video autoplay playsinline ${t.muted ? 'muted' : ''}></video>`
            : `
              <div class="video-placeholder">
                <div class="avatar" style="width:58px;height:58px;font-size:1.25rem;background:${escapeHtml(t.color)}">
                  ${escapeHtml(getInitials(t.name))}
                </div>
                <span style="font-size:0.82rem;">Camera off</span>
              </div>
            `
        }
        <div class="tile-label">
          <span>${escapeHtml(t.name)}</span>
          ${t.screenSharing ? '<span style="color:#60a5fa;">Presenting</span>' : ''}
          ${!t.audioOn ? '<span style="color:#fca5a5;">Muted</span>' : ''}
        </div>
      </div>
    `
    )
    .join('');

  for (const t of tiles) {
    if (t.stream && t.hasVideo) {
      const videoEl = grid.querySelector(`[data-tile="${CSS.escape(t.key)}"] video`);
      if (videoEl && videoEl.srcObject !== t.stream) {
        videoEl.srcObject = t.stream;
      }
    }
  }

  const countEl = document.getElementById('participant-count');
  if (countEl) {
    countEl.textContent = `${tiles.length} participant${tiles.length === 1 ? '' : 's'}`;
  }
}

function renderSidebarContent() {
  const body = document.getElementById('sidebar-body');
  const footer = document.getElementById('sidebar-footer');
  if (!body || !footer) return;

  if (state.sidebarTab === 'chat') {
    body.innerHTML = `
      ${
        state.lastCipherPreview
          ? `<div class="cipher-preview">Last E2EE wire payload: ${escapeHtml(state.lastCipherPreview)}</div>`
          : ''
      }
      ${
        state.messages.length === 0
          ? '<div style="font-size:0.85rem;color:var(--ink-muted);">End-to-end encrypted chat is ready. Messages are encrypted with AES-256-GCM before leaving your browser.</div>'
          : state.messages
              .map(
                (m) => `
            <div class="chat-msg">
              <div style="display:flex;justify-content:space-between;font-size:0.75rem;color:var(--ink-muted);margin-bottom:0.2rem;">
                <strong style="color:var(--ink);">${escapeHtml(m.sender)}</strong>
                <span>${escapeHtml(m.time)}</span>
              </div>
              <div style="word-break:break-word;">${escapeHtml(m.text)}</div>
            </div>
          `
              )
              .join('')
      }
    `;
    body.scrollTop = body.scrollHeight;

    footer.innerHTML = `
      <form id="chat-form" style="display:flex;gap:0.5rem;">
        <input class="input" id="chat-input" required placeholder="Send encrypted message..." />
        <button class="btn btn-primary btn-sm" type="submit">Send</button>
      </form>
    `;

    document.getElementById('chat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('chat-input');
      const text = input.value.trim();
      if (!text || !state.cryptoKey) return;

      const { iv, ciphertext } = await encryptJson(state.cryptoKey, { text });
      state.lastCipherPreview = `${iv.slice(0, 12)}... / ${ciphertext.slice(0, 28)}...`;
      state.socket.emit('room:encrypted-chat', {
        iv,
        ciphertext,
        sentAt: new Date().toISOString(),
      });
      input.value = '';
    });
  } else {
    body.innerHTML =
      state.files.length === 0
        ? '<div style="font-size:0.85rem;color:var(--ink-muted);">No encrypted files shared yet. Files are encrypted client-side before upload.</div>'
        : state.files
            .map(
              (f) => `
          <div class="chat-msg" style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">
            <div style="min-width:0;">
              <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(f.file_name)}</div>
              <div style="font-size:0.75rem;color:var(--ink-muted);">
                ${escapeHtml(formatBytes(f.size_bytes))} &bull; ${escapeHtml(f.uploader_name)}
              </div>
            </div>
            <button class="btn btn-outline btn-sm download-file-btn" data-file-id="${f.id}" type="button">
              Decrypt
            </button>
          </div>
        `
            )
            .join('');

    body.querySelectorAll('.download-file-btn').forEach((btn) => {
      btn.addEventListener('click', () => downloadAndDecryptFile(Number(btn.dataset.fileId)));
    });

    footer.innerHTML = `
      <label class="btn btn-primary" style="width:100%;cursor:pointer;">
        <span>Encrypt &amp; Share File (&le; 5 MB)</span>
        <input id="file-upload-input" type="file" style="display:none;" />
      </label>
    `;

    document.getElementById('file-upload-input').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      await encryptAndUploadFile(file);
      e.target.value = '';
    });
  }
}

async function encryptAndUploadFile(file) {
  if (file.size > 5 * 1024 * 1024) {
    showToast('File must be 5 MB or smaller', 'error');
    return;
  }
  try {
    const buffer = await file.arrayBuffer();
    const { iv, ciphertext } = await encryptBytes(state.cryptoKey, buffer);
    state.lastCipherPreview = `${iv.slice(0, 12)}... / ${ciphertext.slice(0, 28)}...`;

    const { file: saved } = await apiFetch(
      `/api/rooms/${encodeURIComponent(state.activeRoomCode)}/files`,
      {
        method: 'POST',
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          iv,
          ciphertext,
        }),
      }
    );

    state.socket.emit('room:file-shared', { file: saved });
    await refreshRoomFiles();
    showToast(`Encrypted & shared "${file.name}"`);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function downloadAndDecryptFile(fileId) {
  try {
    const { file } = await apiFetch(`/api/rooms/files/${fileId}`);
    const plainBuffer = await decryptBytes(state.cryptoKey, file.iv, file.ciphertext);
    const blob = new Blob([plainBuffer], { type: file.mime_type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.file_name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast(`Decrypted "${file.file_name}"`);
  } catch {
    showToast('Failed to decrypt file — verify your room passphrase', 'error');
  }
}

async function refreshRoomFiles() {
  if (!state.activeRoomCode) return;
  const { files } = await apiFetch(
    `/api/rooms/${encodeURIComponent(state.activeRoomCode)}/files`
  );
  state.files = files;
  if (state.sidebarTab === 'files') renderSidebarContent();
}

function createPeerConnection(remoteSocketId, participant, isInitiator) {
  const pc = new RTCPeerConnection(ICE_CONFIG);
  const remoteStream = new MediaStream();
  state.peers.set(remoteSocketId, { pc, participant, stream: remoteStream });

  const activeVideoStream = state.screenSharing ? state.screenStream : state.localStream;
  if (state.localStream) {
    for (const track of state.localStream.getAudioTracks()) {
      pc.addTrack(track, state.localStream);
    }
  }
  if (activeVideoStream) {
    for (const track of activeVideoStream.getVideoTracks()) {
      pc.addTrack(track, activeVideoStream);
    }
  }

  pc.onicecandidate = (event) => {
    if (event.candidate) {
      state.socket.emit('webrtc:ice-candidate', {
        targetSocketId: remoteSocketId,
        candidate: event.candidate,
      });
    }
  };

  pc.ontrack = (event) => {
    for (const track of event.streams[0]?.getTracks() || [event.track]) {
      remoteStream.addTrack(track);
    }
    renderVideoGrid();
  };

  if (isInitiator) {
    pc.createOffer()
      .then((offer) => pc.setLocalDescription(offer))
      .then(() => {
        state.socket.emit('webrtc:offer', {
          targetSocketId: remoteSocketId,
          offer: pc.localDescription,
        });
      })
      .catch(() => {});
  }

  renderVideoGrid();
  return pc;
}

async function toggleScreenShare() {
  if (state.screenSharing) {
    stopScreenShare();
    return;
  }
  if (!navigator.mediaDevices?.getDisplayMedia) {
    showToast('Screen sharing is not supported in this browser', 'error');
    return;
  }

  try {
    const screenStream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: false,
    });
    const screenTrack = screenStream.getVideoTracks()[0];
    state.screenStream = screenStream;
    state.screenSharing = true;

    for (const { pc } of state.peers.values()) {
      const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (videoSender) {
        await videoSender.replaceTrack(screenTrack);
      } else {
        pc.addTrack(screenTrack, screenStream);
      }
    }

    screenTrack.onended = () => stopScreenShare();
    state.socket.emit('media:state', {
      videoOn: state.videoOn,
      audioOn: state.audioOn,
      screenSharing: true,
    });
    updateDockButtons();
    renderVideoGrid();
  } catch {
    showToast('Screen share cancelled');
  }
}

function stopScreenShare() {
  if (!state.screenSharing) return;
  state.screenStream?.getTracks().forEach((t) => t.stop());
  state.screenStream = null;
  state.screenSharing = false;

  const camTrack = state.localStream?.getVideoTracks()[0] || null;
  for (const { pc } of state.peers.values()) {
    const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
    if (videoSender && camTrack) {
      videoSender.replaceTrack(camTrack).catch(() => {});
    }
  }

  state.socket?.emit('media:state', {
    videoOn: state.videoOn,
    audioOn: state.audioOn,
    screenSharing: false,
  });
  updateDockButtons();
  renderVideoGrid();
}

function updateDockButtons() {
  const micBtn = document.getElementById('toggle-mic-btn');
  const camBtn = document.getElementById('toggle-cam-btn');
  const shareBtn = document.getElementById('toggle-share-btn');
  if (micBtn) {
    micBtn.textContent = state.audioOn ? 'Mute Mic' : 'Unmute Mic';
    micBtn.className = `btn ${state.audioOn ? 'btn-outline' : 'btn-active-warn'}`;
  }
  if (camBtn) {
    camBtn.textContent = state.videoOn ? 'Stop Camera' : 'Start Camera';
    camBtn.className = `btn ${state.videoOn ? 'btn-outline' : 'btn-active-warn'}`;
  }
  if (shareBtn) {
    shareBtn.textContent = state.screenSharing ? 'Stop Sharing' : 'Share Screen';
    shareBtn.className = `btn ${state.screenSharing ? 'btn-active-warn' : 'btn-primary'}`;
  }
}

async function leaveRoom() {
  stopScreenShare();
  state.localStream?.getTracks().forEach((t) => t.stop());
  state.localStream = null;

  for (const { pc } of state.peers.values()) {
    pc.close();
  }
  state.peers.clear();

  if (state.socket) {
    state.socket.emit('room:leave');
    state.socket.disconnect();
    state.socket = null;
  }

  state.activeRoomCode = null;
  state.cryptoKey = null;
  state.messages = [];
  state.files = [];
  state.whiteboard = null;
  renderTopbar();
}

async function enterRoom(roomCode, passphrase) {
  state.activeRoomCode = roomCode;
  state.passphrase = passphrase;
  state.cryptoKey = await deriveRoomKey(roomCode, passphrase);
  state.localStream = await acquireLocalMedia();
  state.messages = [];
  state.stageTab = 'video';
  state.sidebarTab = 'chat';

  renderTopbar();

  const root = document.getElementById('app-root');
  root.innerHTML = `
    <div class="room-shell">
      <section class="stage-col">
        <div class="stage-bar">
          <div>
            <strong style="font-size:1.1rem;">Room: <code>${escapeHtml(roomCode)}</code></strong>
            <span id="participant-count" style="margin-left:0.6rem;font-size:0.84rem;color:var(--ink-muted);">1 participant</span>
          </div>
          <div style="display:flex;gap:0.6rem;align-items:center;flex-wrap:wrap;">
            <div class="stage-tabs">
              <button class="tab-btn active" id="stage-video-tab" type="button">Video &amp; Screen</button>
              <button class="tab-btn" id="stage-wb-tab" type="button">Whiteboard</button>
            </div>
            <button class="btn btn-outline btn-sm" id="copy-invite-btn" type="button">Copy Invite</button>
          </div>
        </div>

        <div class="video-grid" id="video-grid"></div>

        <div class="whiteboard-wrap" id="whiteboard-panel" style="display:none;">
          <div class="wb-toolbar">
            <select class="select" id="wb-tool" style="width:120px;">
              <option value="pen">Pen</option>
              <option value="rect">Rectangle</option>
              <option value="text">Text</option>
              <option value="eraser">Eraser</option>
            </select>
            <input type="color" id="wb-color" value="#1e293b" title="Stroke color" style="width:40px;height:36px;border:none;background:transparent;cursor:pointer;" />
            <input type="range" id="wb-size" min="1" max="14" value="3" title="Brush size" />
            <button class="btn btn-outline btn-sm" id="wb-clear-btn" type="button">Clear Board</button>
          </div>
          <div class="wb-canvas-box">
            <canvas id="whiteboard-canvas"></canvas>
          </div>
        </div>

        <div class="controls-dock">
          <button class="btn btn-outline" id="toggle-mic-btn" type="button">Mute Mic</button>
          <button class="btn btn-outline" id="toggle-cam-btn" type="button">Stop Camera</button>
          <button class="btn btn-primary" id="toggle-share-btn" type="button">Share Screen</button>
          <button class="btn btn-danger" id="leave-room-btn" type="button">Leave Room</button>
        </div>
      </section>

      <aside class="collab-sidebar">
        <div class="sidebar-tabs">
          <button class="sidebar-tab active" id="side-chat-tab" type="button">Encrypted Chat</button>
          <button class="sidebar-tab" id="side-files-tab" type="button">Encrypted Files</button>
        </div>
        <div class="sidebar-body" id="sidebar-body"></div>
        <div class="sidebar-footer" id="sidebar-footer"></div>
      </aside>
    </div>
  `;

  updateDockButtons();
  renderVideoGrid();
  renderSidebarContent();

  // Initialize collaborative whiteboard
  state.whiteboard = createWhiteboardController(
    document.getElementById('whiteboard-canvas'),
    {
      onAction: async (action) => {
        if (!state.cryptoKey || !state.socket) return;
        const { iv, ciphertext } = await encryptJson(state.cryptoKey, action);
        state.socket.emit('room:encrypted-draw', { iv, ciphertext });
      },
      onClear: () => {
        state.socket?.emit('room:whiteboard-clear');
      },
    }
  );

  document.getElementById('wb-tool').addEventListener('change', (e) => {
    state.whiteboard.setTool(e.target.value);
  });
  document.getElementById('wb-color').addEventListener('input', (e) => {
    state.whiteboard.setColor(e.target.value);
  });
  document.getElementById('wb-size').addEventListener('input', (e) => {
    state.whiteboard.setSize(e.target.value);
  });
  document.getElementById('wb-clear-btn').addEventListener('click', () => {
    state.whiteboard.clearAll();
  });

  document.getElementById('stage-video-tab').addEventListener('click', () => {
    state.stageTab = 'video';
    document.getElementById('stage-video-tab').classList.add('active');
    document.getElementById('stage-wb-tab').classList.remove('active');
    document.getElementById('video-grid').style.display = 'grid';
    document.getElementById('whiteboard-panel').style.display = 'none';
  });

  document.getElementById('stage-wb-tab').addEventListener('click', () => {
    state.stageTab = 'whiteboard';
    document.getElementById('stage-wb-tab').classList.add('active');
    document.getElementById('stage-video-tab').classList.remove('active');
    document.getElementById('video-grid').style.display = 'none';
    document.getElementById('whiteboard-panel').style.display = 'flex';
    state.whiteboard.resize();
  });

  document.getElementById('side-chat-tab').addEventListener('click', () => {
    state.sidebarTab = 'chat';
    document.getElementById('side-chat-tab').classList.add('active');
    document.getElementById('side-files-tab').classList.remove('active');
    renderSidebarContent();
  });

  document.getElementById('side-files-tab').addEventListener('click', async () => {
    state.sidebarTab = 'files';
    document.getElementById('side-files-tab').classList.add('active');
    document.getElementById('side-chat-tab').classList.remove('active');
    await refreshRoomFiles();
    renderSidebarContent();
  });

  document.getElementById('copy-invite-btn').addEventListener('click', async () => {
    const inviteUrl = `${window.location.origin}/?room=${encodeURIComponent(roomCode)}#pass=${encodeURIComponent(passphrase)}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      showToast('Invite link + E2EE passphrase copied!');
    } catch {
      window.prompt('Copy this encrypted invite link:', inviteUrl);
    }
  });

  document.getElementById('toggle-mic-btn').addEventListener('click', () => {
    const tracks = state.localStream?.getAudioTracks() || [];
    if (!tracks.length) {
      showToast('No microphone available', 'error');
      return;
    }
    state.audioOn = !state.audioOn;
    tracks.forEach((t) => {
      t.enabled = state.audioOn;
    });
    state.socket.emit('media:state', {
      videoOn: state.videoOn,
      audioOn: state.audioOn,
      screenSharing: state.screenSharing,
    });
    updateDockButtons();
    renderVideoGrid();
  });

  document.getElementById('toggle-cam-btn').addEventListener('click', () => {
    const tracks = state.localStream?.getVideoTracks() || [];
    if (!tracks.length) {
      showToast('No camera available', 'error');
      return;
    }
    state.videoOn = !state.videoOn;
    tracks.forEach((t) => {
      t.enabled = state.videoOn;
    });
    state.socket.emit('media:state', {
      videoOn: state.videoOn,
      audioOn: state.audioOn,
      screenSharing: state.screenSharing,
    });
    updateDockButtons();
    renderVideoGrid();
  });

  document.getElementById('toggle-share-btn').addEventListener('click', toggleScreenShare);

  document.getElementById('leave-room-btn').addEventListener('click', async () => {
    await leaveRoom();
    await renderLobby();
  });

  // Connect Socket.IO
  const socket = window.io({ withCredentials: true });
  state.socket = socket;

  socket.on('connect', () => {
    socket.emit('room:join', {
      roomCode,
      videoOn: state.videoOn,
      audioOn: state.audioOn,
    });
  });

  socket.on('room:state', async ({ participants, whiteboardEvents }) => {
    for (const p of participants) {
      if (!state.peers.has(p.socketId)) {
        createPeerConnection(p.socketId, p, true);
      }
    }
    for (const evt of whiteboardEvents) {
      try {
        const action = await decryptJson(state.cryptoKey, evt.iv, evt.ciphertext);
        state.whiteboard.applyRemoteAction(action);
      } catch {
        // Ignore strokes encrypted under a different passphrase
      }
    }
    await refreshRoomFiles();
  });

  socket.on('room:peer-joined', ({ participant }) => {
    showToast(`${participant.name} joined the room`);
    if (!state.peers.has(participant.socketId)) {
      state.peers.set(participant.socketId, {
        pc: createPeerConnection(participant.socketId, participant, false),
        participant,
        stream: new MediaStream(),
      });
    }
    renderVideoGrid();
  });

  socket.on('room:peer-left', ({ socketId, user }) => {
    const peer = state.peers.get(socketId);
    if (peer) {
      peer.pc.close();
      state.peers.delete(socketId);
      renderVideoGrid();
    }
    if (user?.name) showToast(`${user.name} left`);
  });

  socket.on('room:peer-media', ({ socketId, videoOn, audioOn, screenSharing }) => {
    const peer = state.peers.get(socketId);
    if (peer) {
      peer.participant.videoOn = videoOn;
      peer.participant.audioOn = audioOn;
      peer.participant.screenSharing = screenSharing;
      renderVideoGrid();
    }
  });

  socket.on('webrtc:offer', async ({ fromSocketId, fromUser, offer }) => {
    let peer = state.peers.get(fromSocketId);
    if (!peer) {
      const pc = createPeerConnection(
        fromSocketId,
        {
          socketId: fromSocketId,
          userId: fromUser.id,
          name: fromUser.name,
          avatar_color: fromUser.avatar_color,
          videoOn: true,
          audioOn: true,
          screenSharing: false,
        },
        false
      );
      peer = state.peers.get(fromSocketId);
      peer.pc = pc;
    }
    await peer.pc.setRemoteDescription(new RTCSessionDescription(offer));
    const answer = await peer.pc.createAnswer();
    await peer.pc.setLocalDescription(answer);
    socket.emit('webrtc:answer', {
      targetSocketId: fromSocketId,
      answer: peer.pc.localDescription,
    });
  });

  socket.on('webrtc:answer', async ({ fromSocketId, answer }) => {
    const peer = state.peers.get(fromSocketId);
    if (peer) {
      await peer.pc.setRemoteDescription(new RTCSessionDescription(answer));
    }
  });

  socket.on('webrtc:ice-candidate', async ({ fromSocketId, candidate }) => {
    const peer = state.peers.get(fromSocketId);
    if (peer && candidate) {
      await peer.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
    }
  });

  socket.on('room:encrypted-chat', async ({ fromUser, iv, ciphertext, sentAt }) => {
    state.lastCipherPreview = `${iv.slice(0, 12)}... / ${ciphertext.slice(0, 28)}...`;
    let text = '[Unable to decrypt with current passphrase]';
    try {
      const decrypted = await decryptJson(state.cryptoKey, iv, ciphertext);
      text = decrypted.text;
    } catch {
      // Mismatched passphrase
    }
    state.messages.push({
      sender: fromUser.name,
      text,
      time: new Date(sentAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
    });
    if (state.sidebarTab === 'chat') renderSidebarContent();
  });

  socket.on('room:encrypted-draw', async ({ iv, ciphertext }) => {
    try {
      const action = await decryptJson(state.cryptoKey, iv, ciphertext);
      state.whiteboard?.applyRemoteAction(action);
    } catch {
      // Mismatched passphrase
    }
  });

  socket.on('room:whiteboard-cleared', ({ by }) => {
    state.whiteboard?.clearLocal();
    showToast(`Whiteboard cleared by ${by}`);
  });

  socket.on('room:file-shared', async ({ file }) => {
    showToast(`${file.uploader_name} shared "${file.file_name}"`);
    await refreshRoomFiles();
  });
}

async function bootstrap() {
  try {
    const me = await apiFetch('/api/auth/me');
    state.user = me.user;
  } catch {
    window.location.href = '/auth.html';
    return;
  }

  renderTopbar();
  await renderLobby();
}

await bootstrap();
