import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../../data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');

function loadUsers() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(USERS_FILE)) {
      return {};
    }
    const raw = fs.readFileSync(USERS_FILE, 'utf-8');
    return JSON.parse(raw || '{}');
  } catch (err) {
    console.error('userStore load error:', err.message);
    return {};
  }
}

function saveUsers(users) {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2), 'utf-8');
  } catch (err) {
    console.error('userStore save error:', err.message);
  }
}

export function getUser(id) {
  const users = loadUsers();
  return users[String(id)] || null;
}

export function upsertUser(tgUser) {
  if (!tgUser?.id) return { user: null, isNew: false };
  const users = loadUsers();
  const key = String(tgUser.id);
  const existing = users[key];

  if (!existing) {
    const newUser = {
      id: key,
      first_name: tgUser.first_name || 'Foydalanuvchi',
      username: tgUser.username || null,
      joinedAt: new Date().toISOString(),
      status: 'active',
    };
    users[key] = newUser;
    saveUsers(users);
    return { user: newUser, isNew: true };
  }

  existing.first_name = tgUser.first_name || existing.first_name;
  existing.username = tgUser.username || existing.username;
  if (existing.status === 'left') {
    existing.status = 'active';
  }
  saveUsers(users);
  return { user: existing, isNew: false };
}

export function setUserStatus(id, status) {
  const users = loadUsers();
  const key = String(id);
  if (!users[key]) {
    users[key] = {
      id: key,
      first_name: 'Noma’lum',
      username: null,
      joinedAt: new Date().toISOString(),
      status,
    };
  } else {
    users[key].status = status;
  }
  saveUsers(users);
  return users[key];
}

export function getStats() {
  const list = Object.values(loadUsers());
  return {
    total: list.length,
    active: list.filter((u) => u.status === 'active').length,
    banned: list.filter((u) => u.status === 'banned').length,
    left: list.filter((u) => u.status === 'left').length,
  };
}

export function getRecentUsers(limit = 15) {
  return Object.values(loadUsers())
    .sort((a, b) => new Date(b.joinedAt) - new Date(a.joinedAt))
    .slice(0, limit);
}

export function getActiveUsers() {
  return Object.values(loadUsers()).filter((u) => u.status === 'active');
}

