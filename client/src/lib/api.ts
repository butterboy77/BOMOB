import type { BrowseItem, BrowseResult, PlayAction, PlayRef, QueueItem, Repeat } from './types';

async function request<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

const g = (id: string) => `/api/groups/${encodeURIComponent(id)}`;

export const api = {
  transport: (groupId: string, action: 'play' | 'pause' | 'toggle' | 'next' | 'previous') =>
    request(`${g(groupId)}/transport`, { action }),
  seek: (groupId: string, position: number) => request(`${g(groupId)}/seek`, { position }),
  playMode: (groupId: string, opts: { shuffle?: boolean; repeat?: Repeat }) => request(`${g(groupId)}/playmode`, opts),
  groupVolume: (groupId: string, opts: { volume?: number; muted?: boolean }) => request(`${g(groupId)}/volume`, opts),
  roomVolume: (roomId: string, opts: { volume?: number; muted?: boolean }) =>
    request(`/api/rooms/${encodeURIComponent(roomId)}/volume`, opts),
  setMembers: (groupId: string, members: string[]) => request(`${g(groupId)}/members`, { members }),
  order: (groupIds: string[]) => request('/api/order', { groupIds }),

  browse: (id: string, start = 0) =>
    request<BrowseResult>(`/api/browse?id=${encodeURIComponent(id)}&start=${start}&count=100`),
  search: (q: string) => request<{ sections: { title: string; items: BrowseItem[] }[] }>(`/api/search?q=${encodeURIComponent(q)}`),
  play: (groupId: string, item: PlayRef, action: PlayAction) => request(`${g(groupId)}/play`, { item, action }),

  queue: (groupId: string) => request<{ items: QueueItem[]; total: number; version: string }>(`${g(groupId)}/queue`),
  queuePlay: (groupId: string, position: number) => request(`${g(groupId)}/queue/play`, { position }),
  queueMove: (groupId: string, from: number, to: number) => request(`${g(groupId)}/queue/move`, { from, to }),
  queueRemove: (groupId: string, positions: number[]) => request(`${g(groupId)}/queue/remove`, { positions }),
  queueClear: (groupId: string) => request(`${g(groupId)}/queue/clear`, {}),
};
