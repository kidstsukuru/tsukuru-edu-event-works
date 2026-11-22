import { supabase } from '../supabase.js';

const STORAGE_KEY = 'gallery-like-client-key';
const LIKED_IDS_KEY = 'gallery-liked-game-ids';

function randomKey() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID().replace(/-/g, '');
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/** 端末ごとの匿名キー（いいねの二重押し防止） */
export function getLikeClientKey() {
  try {
    let key = localStorage.getItem(STORAGE_KEY);
    if (!key || key.length < 8) {
      key = randomKey().slice(0, 64);
      localStorage.setItem(STORAGE_KEY, key);
    }
    return key;
  } catch {
    return randomKey().slice(0, 64);
  }
}

function readLikedIds() {
  try {
    const raw = localStorage.getItem(LIKED_IDS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

function writeLikedIds(ids) {
  try {
    localStorage.setItem(LIKED_IDS_KEY, JSON.stringify([...ids]));
  } catch {
    /* ignore quota / private mode */
  }
}

export function hasLikedGame(gameId) {
  return readLikedIds().has(String(gameId));
}

export function setLikedGameLocal(gameId, liked) {
  const ids = readLikedIds();
  const id = String(gameId);
  if (liked) ids.add(id);
  else ids.delete(id);
  writeLikedIds(ids);
}

/**
 * いいねのON/OFFを切り替えて、最新の件数と状態を返す
 */
export async function toggleGameLike(gameId) {
  const clientKey = getLikeClientKey();
  const { data, error } = await supabase.rpc('toggle_game_like', {
    p_game_id: gameId,
    p_client_key: clientKey,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  const likeCount = Number(row?.like_count ?? 0);
  const liked = Boolean(row?.liked);
  setLikedGameLocal(gameId, liked);
  return { likeCount, liked };
}

export function formatLikeCount(count) {
  const n = Math.max(0, Number(count) || 0);
  return n.toLocaleString('ja-JP');
}
