import type {
  PersonProfile,
  PersonVideoSortMode,
  VideoItem,
} from '../types/archive';

/**
 * Returns all active (non-archived-duplicate) videos where a person's face appears,
 * matching either personId, canonical name, or any known alias.
 */
export function getVideosForPerson(
  person: PersonProfile,
  videos: VideoItem[]
): VideoItem[] {
  const knownNames = new Set(
    [person.name, ...(person.aliases ?? [])]
      .map((n) => n.trim().toLowerCase())
      .filter(Boolean)
  );

  return videos.filter((video) => {
    if (video.archivedDuplicateOf) return false;
    return video.faces.some((face) => {
      if (face.personId && face.personId === person.id) return true;
      if (face.personName && knownNames.has(face.personName.trim().toLowerCase())) {
        return true;
      }
      return false;
    });
  });
}

function getEventDateTimestamp(video: VideoItem): number {
  const raw = video.metadata.eventDate?.trim();
  if (raw) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.UTC(video.metadata.eventYear, 0, 1);
}

/**
 * Sorts a person's video appearances by popularity, upload date, event date, or year.
 */
export function sortPersonVideos(
  videos: VideoItem[],
  sortMode: PersonVideoSortMode
): VideoItem[] {
  const copy = [...videos];

  switch (sortMode) {
    case 'terpopuler':
      return copy.sort((a, b) => {
        if (b.views !== a.views) return b.views - a.views;
        if (b.likes !== a.likes) return b.likes - a.likes;
        return Date.parse(b.uploadedAt) - Date.parse(a.uploadedAt);
      });

    case 'tanggal-upload':
      return copy.sort((a, b) => {
        const diff = Date.parse(b.uploadedAt) - Date.parse(a.uploadedAt);
        if (diff !== 0) return diff;
        return b.views - a.views;
      });

    case 'tanggal-kejadian':
      return copy.sort((a, b) => {
        const diff = getEventDateTimestamp(b) - getEventDateTimestamp(a);
        if (diff !== 0) return diff;
        return b.views - a.views;
      });

    case 'tahun':
      return copy.sort((a, b) => {
        if (b.metadata.eventYear !== a.metadata.eventYear) {
          return b.metadata.eventYear - a.metadata.eventYear;
        }
        const dateDiff = getEventDateTimestamp(b) - getEventDateTimestamp(a);
        if (dateDiff !== 0) return dateDiff;
        return b.views - a.views;
      });

    default:
      return copy;
  }
}

/**
 * Filters people by canonical name, any known alias, role, region, or short bio,
 * and optionally restricts to people the user follows.
 */
export function filterPeopleDirectory(
  people: PersonProfile[],
  query: string,
  options?: { onlyFollowedIds?: string[] }
): PersonProfile[] {
  const followedSet = options?.onlyFollowedIds ? new Set(options.onlyFollowedIds) : null;
  const normalizedQuery = query.trim().toLowerCase();

  return people.filter((person) => {
    if (followedSet && !followedSet.has(person.id)) {
      return false;
    }
    if (!normalizedQuery) return true;

    const haystack = [
      person.name,
      ...(person.aliases ?? []),
      person.role,
      person.region,
      person.bio ?? '',
      person.activeEra ?? '',
    ]
      .join(' ')
      .toLowerCase();

    return haystack.includes(normalizedQuery);
  });
}

export interface PersonAppearanceSummary {
  videoCount: number;
  totalViews: number;
  earliestYear: number | null;
  latestYear: number | null;
  yearSpanLabel: string;
}

export function getPersonAppearanceSummary(
  person: PersonProfile,
  videos: VideoItem[]
): PersonAppearanceSummary {
  const appearances = getVideosForPerson(person, videos);
  if (appearances.length === 0) {
    return {
      videoCount: 0,
      totalViews: 0,
      earliestYear: null,
      latestYear: null,
      yearSpanLabel: person.activeEra || 'Belum ada arsip',
    };
  }

  const years = appearances.map((v) => v.metadata.eventYear).sort((a, b) => a - b);
  const earliestYear = years[0];
  const latestYear = years[years.length - 1];
  const totalViews = appearances.reduce((sum, v) => sum + v.views, 0);

  return {
    videoCount: appearances.length,
    totalViews,
    earliestYear,
    latestYear,
    yearSpanLabel:
      earliestYear === latestYear ? String(earliestYear) : `${earliestYear}–${latestYear}`,
  };
}

/**
 * Formats YYYY-MM-DD archival event dates into clean Indonesian editorial dates.
 */
export function formatArchivalEventDate(eventDate: string | undefined, eventYear: number): string {
  if (!eventDate) return `Tahun ${eventYear}`;
  const parsed = new Date(`${eventDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return `Tahun ${eventYear}`;
  return parsed.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
