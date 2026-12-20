# CodeAlpha Full Stack Task 4 — Real-Time Communication App (`PulseMeet`)

A video conferencing and real-time collaboration application built with **HTML, CSS, JavaScript**, **WebRTC**, **Socket.IO**, **Web Crypto API (AES-256-GCM)**, **Express.js**, and **SQLite** (`node:sqlite`).

## Core Features

- **User Authentication**: Sign up / sign in (`bcryptjs` + JWT `httpOnly` cookies) enforced on both REST APIs and Socket.IO handshakes.
- **Multi-User Video Calling (WebRTC)**: Peer-to-peer WebRTC mesh (`RTCPeerConnection`) with Socket.IO offer/answer/ICE signaling, mic/camera toggles, and graceful fallback when no camera/mic is attached.
- **Screen Sharing**: One-click `getDisplayMedia` screen sharing that replaces video tracks across connected peers cleanly.
- **Collaborative Whiteboard**: Shared HTML5 canvas supporting Pen, Rectangle, Text, Eraser, colors, brush sizing, and Clear Board synced in real time.
- **End-to-End Data Encryption (AES-256-GCM)**: Chat messages, whiteboard strokes, and shared files are encrypted client-side via Web Crypto (`PBKDF2` + `AES-GCM`) using the room passphrase; the server only relays and stores `{ iv, ciphertext }`.
- **Encrypted File Sharing**: Upload files up to 5 MB encrypted client-side to SQLite and decrypt/download them on any participant's browser with the matching room passphrase.

## Demo Credentials

Seeded demo accounts share the password `password123`:
- `ava@pulsemeet.app`
- `liam@pulsemeet.app`
- `zoe@pulsemeet.app`

## Getting Started

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Start the server**
   ```bash
   npm start
   ```
   Open `http://localhost:3003`.

3. **Run tests**
   ```bash
   npm test
   ```
---

## Author & Portfolio

Built by **Bright Bentum Eshun (DEV CYPHER)** — explore more projects and technical writing at **[https://phantom-cypher.github.io/](https://phantom-cypher.github.io/)**.