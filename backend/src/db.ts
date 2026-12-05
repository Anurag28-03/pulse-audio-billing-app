import Database from 'better-sqlite3';

export interface User {
  id: string;
  phone: string;
  name: string;
  role: 'caller' | 'listener';
  balance: number;
}

export interface CallRecord {
  id: string;
  caller_id: string;
  listener_id: string;
  status: 'active' | 'ended';
  started_at_ms: number;
  ended_at_ms: number | null;
  minutes_billed: number;
  end_reason: string | null;
}

export function createDatabase(dbPath = 'pulse.db') {
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      phone TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('caller', 'listener')),
      balance INTEGER NOT NULL DEFAULT 0 CHECK(balance >= 0)
    );

    CREATE TABLE IF NOT EXISTS otps (
      phone TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      expires_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS calls (
      id TEXT PRIMARY KEY,
      caller_id TEXT NOT NULL,
      listener_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('active', 'ended')),
      started_at_ms INTEGER NOT NULL,
      ended_at_ms INTEGER,
      minutes_billed INTEGER NOT NULL DEFAULT 0,
      end_reason TEXT,
      FOREIGN KEY(caller_id) REFERENCES users(id),
      FOREIGN KEY(listener_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS call_charges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      call_id TEXT NOT NULL,
      minute_index INTEGER NOT NULL,
      amount INTEGER NOT NULL,
      created_at_ms INTEGER NOT NULL,
      UNIQUE(call_id, minute_index),
      FOREIGN KEY(call_id) REFERENCES calls(id)
    );
  `);

  const upsertUser = db.prepare(`
    INSERT INTO users (id, phone, name, role, balance)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO NOTHING
  `);

  // Seeded callers (+910000000001 starts at ₹0 per assessment spec)
  upsertUser.run('caller-1', '+910000000001', 'Test Caller', 'caller', 0);
  upsertUser.run('caller-2', '+910000000002', 'Demo Caller', 'caller', 10);

  // Seeded listeners (all auto-accept calls)
  upsertUser.run('listener-1', '+919000000001', 'Asha', 'listener', 0);
  upsertUser.run('listener-2', '+919000000002', 'Rohan', 'listener', 0);
  upsertUser.run('listener-3', '+919000000003', 'Meera', 'listener', 0);

  return db;
}
