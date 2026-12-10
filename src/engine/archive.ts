import type { ArchivedTab, ArchiveRetentionDays, CalculatorTab } from '../types';
import { isBareHeadingPrompt } from './tabNaming';

interface WallClockParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
}

const ZONE_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

function getSystemTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function getZonePartsFormatter(timeZone: string): { tz: string; formatter: Intl.DateTimeFormat } {
  const cached = ZONE_FORMATTER_CACHE.get(timeZone);
  if (cached) return { tz: timeZone, formatter: cached };

  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    ZONE_FORMATTER_CACHE.set(timeZone, formatter);
    return { tz: timeZone, formatter };
  } catch {
    if (timeZone !== 'UTC') {
      return getZonePartsFormatter('UTC');
    }
    throw new Error('Failed to create UTC Intl.DateTimeFormat');
  }
}

function resolveValidTimeZone(tz?: string): string {
  const candidate = tz || getSystemTimeZone();
  return getZonePartsFormatter(candidate).tz;
}

function getWallClockParts(epochMs: number, tz: string): WallClockParts {
  const { formatter } = getZonePartsFormatter(tz);
  const parts = formatter.formatToParts(new Date(epochMs));
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const part of parts) {
    if (part.type === 'year') year = Number(part.value);
    else if (part.type === 'month') month = Number(part.value);
    else if (part.type === 'day') day = Number(part.value);
    else if (part.type === 'hour') hour = Number(part.value) % 24;
    else if (part.type === 'minute') minute = Number(part.value);
    else if (part.type === 'second') second = Number(part.value);
  }

  const millisecond = ((epochMs % 1000) + 1000) % 1000;
  return { year, month, day, hour, minute, second, millisecond };
}

function getZoneOffsetMs(epochMs: number, tz: string): number {
  const p = getWallClockParts(epochMs, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, p.millisecond);
  return asUtc - epochMs;
}

/**
 * Converts a local wall-clock date/time in `tz` to UTC epoch milliseconds,
 * matching Temporal `disambiguation: 'compatible'` across DST transitions.
 */
function wallTimeToEpochMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  millisecond: number,
  tz: string
): number {
  const targetWallAsUtc = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);

  const offset1 = getZoneOffsetMs(targetWallAsUtc, tz);
  const candidate1 = targetWallAsUtc - offset1;
  if (getZoneOffsetMs(candidate1, tz) === offset1) {
    return candidate1;
  }

  const offset2 = getZoneOffsetMs(candidate1, tz);
  const candidate2 = targetWallAsUtc - offset2;
  if (getZoneOffsetMs(candidate2, tz) === offset2) {
    return candidate2;
  }

  // Nonexistent spring-forward gap time (e.g. 02:30 during 02:00 -> 03:00 jump):
  // advance forward using the pre-transition offset, matching Temporal `compatible`.
  const preGapOffset = getZoneOffsetMs(targetWallAsUtc - 6 * 3_600_000, tz);
  return targetWallAsUtc - preGapOffset;
}

function formatIsoDuration(days: number, hours: number, minutes: number): string {
  if (days <= 0 && hours <= 0 && minutes <= 0) return 'PT0S';
  let out = 'P';
  if (days > 0) out += `${days}D`;
  if (hours > 0 || minutes > 0) {
    out += 'T';
    if (hours > 0) out += `${hours}H`;
    if (minutes > 0) out += `${minutes}M`;
  }
  return out;
}

interface DurationFormatLike {
  format: (input: { days?: number; hours?: number; minutes?: number }) => string;
}

let cachedDurationFormatter: DurationFormatLike | null | undefined;

function getDurationFormatter(): DurationFormatLike | null {
  if (cachedDurationFormatter !== undefined) return cachedDurationFormatter;
  try {
    const ctor = (
      Intl as unknown as {
        DurationFormat?: new (locale: string, options: { style: 'short' }) => DurationFormatLike;
      }
    ).DurationFormat;
    cachedDurationFormatter = ctor ? new ctor('en-US', { style: 'short' }) : null;
  } catch {
    cachedDurationFormatter = null;
  }
  return cachedDurationFormatter;
}

function formatShortDuration(days: number, hours: number, minutes: number): string {
  const formatter = getDurationFormatter();
  if (formatter) {
    if (days >= 1) return formatter.format({ days });
    if (hours >= 1) return formatter.format({ hours });
    return formatter.format({ minutes: Math.max(1, minutes) });
  }
  if (days >= 1) return `${days} ${days === 1 ? 'day' : 'days'}`;
  if (hours >= 1) return `${hours} hr`;
  return `${Math.max(1, minutes)} min`;
}

export function isTabWorthArchiving(tab: CalculatorTab): boolean {
  const hasContent = tab.rows.some((r) => {
    const trimmed = r.text.trim();
    return trimmed.length > 0 && !isBareHeadingPrompt(trimmed);
  });
  return hasContent || Boolean(tab.isCustomTitle);
}

export function createArchivedTab(tab: CalculatorTab, nowEpochMs?: number): ArchivedTab {
  const tz = resolveValidTimeZone();
  const epochMs = nowEpochMs ?? Date.now();
  return {
    archiveId: `arc-${epochMs.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    tab,
    archivedAtEpochMs: epochMs,
    archivedTimeZone: tz,
  };
}

export interface ArchiveStatusInfo {
  isExpired: boolean;
  remainingText: string;
  isoRemaining: string;
  nonEmptyLineCount: number;
  previewText: string;
}

interface ArchiveExpiryCacheEntry {
  archivedAtEpochMs: number;
  archivedTimeZone: string | undefined;
  resolvedTz: string;
  expiresByRetention: Partial<Record<ArchiveRetentionDays, number>>;
}

const ARCHIVE_EXPIRY_CACHE = new WeakMap<ArchivedTab, ArchiveExpiryCacheEntry>();

function getCachedArchiveExpiryRecord(entry: ArchivedTab): ArchiveExpiryCacheEntry {
  const cached = ARCHIVE_EXPIRY_CACHE.get(entry);
  if (
    cached &&
    cached.archivedAtEpochMs === entry.archivedAtEpochMs &&
    cached.archivedTimeZone === entry.archivedTimeZone
  ) {
    return cached;
  }
  const resolvedTz = resolveValidTimeZone(entry.archivedTimeZone);
  const fresh: ArchiveExpiryCacheEntry = {
    archivedAtEpochMs: entry.archivedAtEpochMs,
    archivedTimeZone: entry.archivedTimeZone,
    resolvedTz,
    expiresByRetention: {},
  };
  ARCHIVE_EXPIRY_CACHE.set(entry, fresh);
  return fresh;
}

export function getArchiveExpiresEpochMs(
  entry: ArchivedTab,
  retentionDays: ArchiveRetentionDays
): number {
  const record = getCachedArchiveExpiryRecord(entry);
  const existing = record.expiresByRetention[retentionDays];
  if (existing !== undefined) return existing;

  const archivedParts = getWallClockParts(entry.archivedAtEpochMs, record.resolvedTz);
  const expiresEpochMs = wallTimeToEpochMs(
    archivedParts.year,
    archivedParts.month,
    archivedParts.day + retentionDays,
    archivedParts.hour,
    archivedParts.minute,
    archivedParts.second,
    archivedParts.millisecond,
    record.resolvedTz
  );
  record.expiresByRetention[retentionDays] = expiresEpochMs;
  return expiresEpochMs;
}

export function isArchiveEntryExpired(
  entry: ArchivedTab,
  retentionDays: ArchiveRetentionDays,
  nowEpochMs?: number
): boolean {
  const nowMs = nowEpochMs ?? Date.now();
  return nowMs >= getArchiveExpiresEpochMs(entry, retentionDays);
}

/**
 * Computes DST-safe calendar-day archive retention duration and localized countdown text
 * using native `Date`, `Intl.DateTimeFormat` parts, and `Intl.DurationFormat`.
 */
export function getArchiveStatusInfo(
  entry: ArchivedTab,
  retentionDays: ArchiveRetentionDays,
  nowEpochMs?: number
): ArchiveStatusInfo {
  const nonEmptyLines = entry.tab.rows.map((r) => r.text.trim()).filter((line) => line.length > 0);
  const nonEmptyLineCount = nonEmptyLines.length;
  const previewText = nonEmptyLines.slice(0, 2).join(' · ') || 'Empty sheet';

  const record = getCachedArchiveExpiryRecord(entry);
  const tz = record.resolvedTz;
  const nowMs = nowEpochMs ?? Date.now();
  const expiresEpochMs = getArchiveExpiresEpochMs(entry, retentionDays);

  if (nowMs >= expiresEpochMs) {
    return {
      isExpired: true,
      remainingText: 'Expired',
      isoRemaining: 'PT0S',
      nonEmptyLineCount,
      previewText,
    };
  }

  const nowParts = getWallClockParts(nowMs, tz);
  const expParts = getWallClockParts(expiresEpochMs, tz);

  let days = Math.max(
    0,
    Math.round(
      (Date.UTC(expParts.year, expParts.month - 1, expParts.day) -
        Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day)) /
        86_400_000
    )
  );
  let anchorMs = wallTimeToEpochMs(
    nowParts.year,
    nowParts.month,
    nowParts.day + days,
    nowParts.hour,
    nowParts.minute,
    nowParts.second,
    nowParts.millisecond,
    tz
  );
  while (days > 0 && anchorMs > expiresEpochMs) {
    days -= 1;
    anchorMs = wallTimeToEpochMs(
      nowParts.year,
      nowParts.month,
      nowParts.day + days,
      nowParts.hour,
      nowParts.minute,
      nowParts.second,
      nowParts.millisecond,
      tz
    );
  }

  const remMinutes = Math.max(0, Math.trunc((expiresEpochMs - anchorMs) / 60_000));
  const hours = Math.floor(remMinutes / 60);
  const minutes = remMinutes % 60;
  const isoRemaining =
    days === 0 && hours === 0 && minutes === 0 ? 'PT1M' : formatIsoDuration(days, hours, minutes);

  return {
    isExpired: false,
    remainingText: `${formatShortDuration(days, hours, minutes)} left`,
    isoRemaining,
    nonEmptyLineCount,
    previewText,
  };
}

export function pruneExpiredArchives(
  archives: ArchivedTab[],
  retentionDays: ArchiveRetentionDays,
  nowEpochMs?: number
): ArchivedTab[] {
  if (archives.length === 0) return archives;
  const nowMs = nowEpochMs ?? Date.now();
  return archives.filter((entry) => !isArchiveEntryExpired(entry, retentionDays, nowMs));
}
