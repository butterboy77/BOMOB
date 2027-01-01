/** Tiny JSON settings store, persisted to DATA_DIR (mount a volume there in Docker). */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Settings {
  /** Preferred display order of rooms (player UUIDs). Groups sort by their first member in this list. */
  roomOrder: string[];
}

const DATA_DIR = process.env.DATA_DIR ?? join(process.cwd(), 'data');
const FILE = join(DATA_DIR, 'settings.json');

let settings: Settings = { roomOrder: [] };

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(readFileSync(FILE, 'utf8'));
    settings = { roomOrder: Array.isArray(raw.roomOrder) ? raw.roomOrder.map(String) : [] };
  } catch {
    // first run – defaults
  }
  return settings;
}

export function getSettings(): Settings {
  return settings;
}

export function saveSettings(patch: Partial<Settings>): Settings {
  settings = { ...settings, ...patch };
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${FILE}.tmp`;
    writeFileSync(tmp, JSON.stringify(settings, null, 2));
    renameSync(tmp, FILE);
  } catch (err) {
    console.error('[store] failed to save settings:', (err as Error).message);
  }
  return settings;
}
