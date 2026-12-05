import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { v4 as uuidv4 } from 'uuid';
import { createDatabase, User } from './db';
import { BillingService } from './billing';

const PORT = Number(process.env.PORT || 3000);
const db = createDatabase(process.env.DB_PATH || 'pulse.db');
const billing = new BillingService(db);

const IS_DEV = process.env.NODE_ENV !== 'production';
let devTimeOffsetMs = 0;

function nowMs(): number {
  return Date.now() + (IS_DEV ? devTimeOffsetMs : 0);
}

const app = express();
app.use(cors());
app.use(express.json());

interface AuthedRequest extends Request {
  user?: User;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Missing bearer token' });
    return;
  }

  const row = db
    .prepare(
      `SELECT u.* FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`
    )
    .get(token) as User | undefined;

  if (!row) {
    res.status(401).json({ error: 'Invalid session token' });
    return;
  }

  req.user = row;
  next();
}

// 1. Request Mock OTP
app.post('/auth/otp/request', (req: Request, res: Response) => {
  const phone = String(req.body?.phone || '').trim();
  if (!phone) {
    res.status(400).json({ error: 'phone is required' });
    return;
  }

  const user = db.prepare(`SELECT * FROM users WHERE phone = ?`).get(phone) as User | undefined;
  if (!user) {
    res.status(404).json({ error: 'User not found. Use seeded caller +910000000001' });
    return;
  }

  const code = '1234';
  const expiresAtMs = Date.now() + 5 * 60 * 1000;

  db.prepare(
    `INSERT INTO otps (phone, code, expires_at_ms)
     VALUES (?, ?, ?)
     ON CONFLICT(phone) DO UPDATE SET code = excluded.code, expires_at_ms = excluded.expires_at_ms`
  ).run(phone, code, expiresAtMs);

  console.log(`[MOCK SMS] OTP for ${phone}: ${code} (expires in 5m)`);

  res.json({
    message: 'OTP generated (mock SMS)',
    dev_otp: code,
    expires_in_seconds: 300,
  });
});

// 2. Verify OTP
app.post('/auth/otp/verify', (req: Request, res: Response) => {
  const phone = String(req.body?.phone || '').trim();
  const code = String(req.body?.code || '').trim();

  const record = db
    .prepare(`SELECT * FROM otps WHERE phone = ?`)
    .get(phone) as { phone: string; code: string; expires_at_ms: number } | undefined;

  if (!record || record.code !== code || Date.now() > record.expires_at_ms) {
    res.status(401).json({ error: 'Invalid or expired OTP' });
    return;
  }

  db.prepare(`DELETE FROM otps WHERE phone = ?`).run(phone);

  const user = db.prepare(`SELECT * FROM users WHERE phone = ?`).get(phone) as User;
  const token = uuidv4();
  db.prepare(`INSERT INTO sessions (token, user_id) VALUES (?, ?)`).run(token, user.id);

  res.json({
    token,
    user: { id: user.id, phone: user.phone, name: user.name, balance: user.balance },
  });
});

// 3. Wallet Balance & Seeded Listeners
app.get('/wallet', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(req.user!.id) as User;
  const listeners = db
    .prepare(`SELECT id, name FROM users WHERE role = 'listener'`)
    .all() as Array<{ id: string; name: string }>;

  res.json({
    balance: user.balance,
    currency: 'INR',
    listeners,
  });
});

// 4. Mock Top-up
app.post('/wallet/topups', requireAuth, (req: AuthedRequest, res: Response) => {
  const amount = Number(req.body?.amount);
  if (!Number.isInteger(amount) || amount <= 0 || amount > 10000) {
    res.status(400).json({ error: 'amount must be a positive integer (1–10000)' });
    return;
  }

  db.prepare(`UPDATE users SET balance = balance + ? WHERE id = ?`).run(amount, req.user!.id);
  const updated = db.prepare(`SELECT balance FROM users WHERE id = ?`).get(req.user!.id) as { balance: number };

  res.json({
    credited: amount,
    balance: updated.balance,
  });
});

// 5. Start Call
app.post('/calls', requireAuth, (req: AuthedRequest, res: Response) => {
  const listenerId = String(req.body?.listener_id || 'listener-1').trim();
  try {
    const snapshot = billing.startCall(req.user!.id, listenerId, nowMs());
    res.status(201).json(snapshot);
  } catch (err: any) {
    if (err.message === 'INSUFFICIENT_BALANCE') {
      res.status(402).json({ error: 'Insufficient wallet balance. Top up at least ₹1.' });
      return;
    }
    if (err.message === 'LISTENER_NOT_FOUND') {
      res.status(404).json({ error: 'Listener not found' });
      return;
    }
    res.status(500).json({ error: err.message || 'Failed to start call' });
  }
});

// 6. Heartbeat (~every 15s)
app.post('/calls/:id/heartbeat', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const snapshot = billing.heartbeat(req.params.id, req.user!.id, nowMs());
    res.json(snapshot);
  } catch (err: any) {
    if (err.message === 'CALL_NOT_FOUND') {
      res.status(404).json({ error: 'Call not found' });
      return;
    }
    res.status(500).json({ error: err.message || 'Heartbeat error' });
  }
});

// 7. End Call
app.post('/calls/:id/end', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const snapshot = billing.endCall(req.params.id, req.user!.id, nowMs());
    res.json(snapshot);
  } catch (err: any) {
    if (err.message === 'CALL_NOT_FOUND') {
      res.status(404).json({ error: 'Call not found' });
      return;
    }
    res.status(500).json({ error: err.message || 'End call error' });
  }
});

// 8. Dev-only clock fast-forward helper (for demo recording)
if (IS_DEV) {
  app.post('/dev/advance-time', requireAuth, (req: AuthedRequest, res: Response) => {
    const seconds = Number(req.body?.seconds);
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 3600) {
      res.status(400).json({ error: 'seconds must be between 1 and 3600' });
      return;
    }

    devTimeOffsetMs += Math.round(seconds * 1000);
    console.log(`[DEV CLOCK] Advanced server clock by +${seconds}s (total offset: ${devTimeOffsetMs / 1000}s)`);

    const activeCall = db
      .prepare(`SELECT id FROM calls WHERE caller_id = ? AND status = 'active' LIMIT 1`)
      .get(req.user!.id) as { id: string } | undefined;

    if (activeCall) {
      const snapshot = billing.heartbeat(activeCall.id, req.user!.id, nowMs());
      res.json({ offset_seconds: devTimeOffsetMs / 1000, call: snapshot });
      return;
    }

    res.json({ offset_seconds: devTimeOffsetMs / 1000, call: null });
  });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Pulse backend listening on http://0.0.0.0:${PORT}`);
});
