export function getDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDateKeyFromTimestamp(ts) {
  return getDateKey(new Date(ts));
}

export function getNextLocalMidnightTs(ts) {
  const d = new Date(ts);
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

export function splitIntervalByLocalDay(startTs, endTs) {
  if (!Number.isFinite(startTs) || !Number.isFinite(endTs) || endTs <= startTs) {
    return [];
  }

  const chunks = [];
  let cursor = startTs;
  while (cursor < endTs) {
    const dayEnd = Math.min(getNextLocalMidnightTs(cursor), endTs);
    chunks.push({
      dateKey: getDateKeyFromTimestamp(cursor),
      startTs: cursor,
      endTs: dayEnd,
      seconds: Math.floor((dayEnd - cursor) / 1000),
    });
    cursor = dayEnd;
  }
  return chunks;
}
