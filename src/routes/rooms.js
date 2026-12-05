const express = require('express');
const { createAuthHelpers } = require('../middleware/auth');

const ROOM_CODE_RE = /^[a-z0-9-]{3,40}$/;

function createRoomsRouter(db) {
  const router = express.Router();
  const { requireAuth } = createAuthHelpers(db);

  const listRoomsStmt = db.prepare(`
    SELECT r.*, u.name AS creator_name
    FROM rooms r
    JOIN users u ON u.id = r.created_by
    ORDER BY r.id DESC
  `);
  const findRoomByCodeStmt = db.prepare('SELECT * FROM rooms WHERE code = ?');
  const insertRoomStmt = db.prepare(
    'INSERT INTO rooms (code, name, created_by) VALUES (?, ?, ?)'
  );
  const listFilesStmt = db.prepare(`
    SELECT id, room_code, uploader_id, uploader_name, file_name, mime_type, size_bytes, created_at
    FROM encrypted_files
    WHERE room_code = ?
    ORDER BY id DESC
  `);
  const insertFileStmt = db.prepare(`
    INSERT INTO encrypted_files (room_code, uploader_id, uploader_name, file_name, mime_type, size_bytes, iv, ciphertext)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const findFileByIdStmt = db.prepare('SELECT * FROM encrypted_files WHERE id = ?');

  router.use(requireAuth);

  router.get('/', (_req, res) => {
    return res.json({ rooms: listRoomsStmt.all() });
  });

  router.post('/', (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const rawCode = typeof req.body?.code === 'string' ? req.body.code.trim().toLowerCase() : '';
    const code =
      rawCode ||
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 32);

    if (name.length < 2) {
      return res.status(400).json({ error: 'Room name must be at least 2 characters' });
    }
    if (!ROOM_CODE_RE.test(code)) {
      return res.status(400).json({
        error: 'Room code must be 3–40 characters (lowercase letters, numbers, hyphens)',
      });
    }
    if (findRoomByCodeStmt.get(code)) {
      return res.status(409).json({ error: 'A room with this code already exists' });
    }

    const result = insertRoomStmt.run(code, name, req.user.id);
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(Number(result.lastInsertRowid));
    return res.status(201).json({ room });
  });

  router.get('/:code/files', (req, res) => {
    const code = req.params.code.trim().toLowerCase();
    return res.json({ files: listFilesStmt.all(code) });
  });

  router.post('/:code/files', (req, res) => {
    const code = req.params.code.trim().toLowerCase();
    if (!ROOM_CODE_RE.test(code)) {
      return res.status(400).json({ error: 'Invalid room code' });
    }

    const fileName =
      typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';
    const mimeType =
      typeof req.body?.mimeType === 'string' && req.body.mimeType.trim()
        ? req.body.mimeType.trim()
        : 'application/octet-stream';
    const sizeBytes = Number(req.body?.sizeBytes);
    const iv = typeof req.body?.iv === 'string' ? req.body.iv : '';
    const ciphertext = typeof req.body?.ciphertext === 'string' ? req.body.ciphertext : '';

    if (!fileName || !iv || !ciphertext) {
      return res.status(400).json({ error: 'Encrypted file payload is incomplete' });
    }
    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > 5 * 1024 * 1024) {
      return res.status(400).json({ error: 'File size must be between 1 byte and 5 MB' });
    }

    // Ensure room exists (auto-register ad-hoc rooms cleanly if valid code)
    if (!findRoomByCodeStmt.get(code)) {
      insertRoomStmt.run(code, code, req.user.id);
    }

    const result = insertFileStmt.run(
      code,
      req.user.id,
      req.user.name,
      fileName,
      mimeType,
      sizeBytes,
      iv,
      ciphertext
    );
    const file = db
      .prepare(
        'SELECT id, room_code, uploader_id, uploader_name, file_name, mime_type, size_bytes, created_at FROM encrypted_files WHERE id = ?'
      )
      .get(Number(result.lastInsertRowid));

    return res.status(201).json({ file });
  });

  router.get('/files/:fileId', (req, res) => {
    const fileId = Number(req.params.fileId);
    if (!Number.isInteger(fileId) || fileId <= 0) {
      return res.status(400).json({ error: 'Invalid file ID' });
    }
    const file = findFileByIdStmt.get(fileId);
    if (!file) {
      return res.status(404).json({ error: 'File not found' });
    }
    return res.json({ file });
  });

  return router;
}

module.exports = { createRoomsRouter };
