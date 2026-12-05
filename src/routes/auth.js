const express = require('express');
const bcrypt = require('bcryptjs');
const { pickAvatarColor } = require('../db');
const {
  signToken,
  setAuthCookie,
  clearAuthCookie,
  createAuthHelpers,
} = require('../middleware/auth');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function createAuthRouter(db) {
  const router = express.Router();
  const { requireAuth } = createAuthHelpers(db);

  const findByEmail = db.prepare('SELECT * FROM users WHERE email = ?');
  const insertUser = db.prepare(
    'INSERT INTO users (name, email, password_hash, avatar_color) VALUES (?, ?, ?, ?)'
  );

  router.post('/register', async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email =
      typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (name.length < 2) {
      return res.status(400).json({ error: 'Name must be at least 2 characters' });
    }
    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({ error: 'Please provide a valid email address' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }
    if (findByEmail.get(email)) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const avatarColor = pickAvatarColor(email);
    const result = insertUser.run(name, email, passwordHash, avatarColor);
    const user = {
      id: Number(result.lastInsertRowid),
      name,
      email,
      avatar_color: avatarColor,
    };

    setAuthCookie(res, signToken(user));
    return res.status(201).json({ user });
  });

  router.post('/login', async (req, res) => {
    const email =
      typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const row = findByEmail.get(email);
    if (!row) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const valid = await bcrypt.compare(password, row.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = {
      id: row.id,
      name: row.name,
      email: row.email,
      avatar_color: row.avatar_color,
    };
    setAuthCookie(res, signToken(user));
    return res.json({ user });
  });

  router.post('/logout', (_req, res) => {
    clearAuthCookie(res);
    return res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => {
    return res.json({ user: req.user });
  });

  return router;
}

module.exports = { createAuthRouter };
