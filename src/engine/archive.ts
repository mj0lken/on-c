import type { Temporal as TemporalNamespace } from 'temporal-polyfill';
import { ArchivedTab, ArchiveRetentionDays, CalculatorTab } from '../types';
import { isBareHeadingPrompt } from './tabNaming';

function tryGetTemporal(): typeof TemporalNamespace | null {
  return (globalThis as unknown as { Temporal?: typeof TemporalNamespace }).Temporal ?? null;
}

function getSystemTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function isTabWorthArchiving(tab: CalculatorTab): boolean {
  const hasContent = tab.rows.some((r) => {
    const trimmed = r.text.trim();
    return trimmed.length > 0 && !isBareHeadingPrompt(trimmed);
  });
  return hasContent || Boolean(tab.isCustomTitle);
}

export function createArchivedTab(tab: CalculatorTab, nowEpochMs?: number): ArchivedTab {
  const T = tryGetTemporal();
  const tz = T ? T.Now.timeZoneId() : getSystemTimeZone();
  const epochMs = nowEpochMs ?? (T ? T.Now.instant().epochMilliseconds : Date.now());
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

/**
 * Computes DST-safe remaining archive retention duration and localized countdown text
 * using `Temporal.ZonedDateTime.until` and `Intl.DurationFormat` (`duration.toLocaleString`).
 */
export function getArchiveStatusInfo(
  entry: ArchivedTab,
  retentionDays: ArchiveRetentionDays,
  nowEpochMs?: number
): ArchiveStatusInfo {
  const nonEmptyLines = entry.tab.rows
    .map((r) => r.text.trim())
    .filter((line) => line.length > 0);
  const nonEmptyLineCount = nonEmptyLines.length;
  const previewText = nonEmptyLines.slice(0, 2).join(' · ') || 'Empty sheet';

  const T = tryGetTemporal();
  if (!T) {
    const nowMs = nowEpochMs ?? Date.now();
    const expiresMs = entry.archivedAtEpochMs + retentionDays * 86_400_000;
    const diffMs = expiresMs - nowMs;
    if (diffMs <= 0) {
      return {
        isExpired: true,
        remainingText: 'Expired',
        isoRemaining: 'PT0M',
        nonEmptyLineCount,
        previewText,
      };
    }
    const totalMinutes = Math.max(1, Math.floor(diffMs / 60_000));
    const days = Math.floor(totalMinutes / 1440);
    const hours = Math.floor((totalMinutes % 1440) / 60);
    const minutes = totalMinutes % 60;
    const remainingText =
      days >= 1
        ? `${days} ${days === 1 ? 'day' : 'days'} left`
        : hours >= 1
          ? `${hours} hr left`
          : `${Math.max(1, minutes)} min left`;
    const isoRemaining =
      days >= 1
        ? `P${days}DT${hours}H${minutes}M`
        : `PT${hours}H${minutes}M`;
    return {
      isExpired: false,
      remainingText,
      isoRemaining,
      nonEmptyLineCount,
      previewText,
    };
  }

  const tz = entry.archivedTimeZone || T.Now.timeZoneId();
  const nowZdt =
    nowEpochMs !== undefined
      ? T.Instant.fromEpochMilliseconds(nowEpochMs).toZonedDateTimeISO(tz)
      : T.Now.zonedDateTimeISO(tz);
  const archivedZdt = T.Instant.fromEpochMilliseconds(
    entry.archivedAtEpochMs
  ).toZonedDateTimeISO(tz);
  const expiresZdt = archivedZdt.add({ days: retentionDays });

  const remaining = nowZdt.until(expiresZdt, {
    largestUnit: 'day',
    smallestUnit: 'minute',
  });

  if (remaining.sign <= 0) {
    return {
      isExpired: true,
      remainingText: 'Expired',
      isoRemaining: remaining.toString(),
      nonEmptyLineCount,
      previewText,
    };
  }

  const displayDur =
    remaining.days >= 1
      ? T.Duration.from({ days: remaining.days })
      : remaining.hours >= 1
        ? T.Duration.from({ hours: remaining.hours })
        : T.Duration.from({ minutes: Math.max(1, remaining.minutes) });

  const formatted = displayDur.toLocaleString('en-US', { style: 'short' });
  return {
    isExpired: false,
    remainingText: `${formatted} left`,
    isoRemaining: remaining.toString(),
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
  return archives.filter(
    (entry) => !getArchiveStatusInfo(entry, retentionDays, nowEpochMs).isExpired
  );
}
