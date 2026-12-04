import { describe, expect, it } from 'vitest';
import { createSeedArchiveState } from '../data/seedData';
import {
  filterPeopleDirectory,
  getPersonAppearanceSummary,
  getVideosForPerson,
  sortPersonVideos,
} from './peopleDirectory';

describe('People Directory, Aliases & Multi-Mode Video Sorting', () => {
  it('finds people by canonical name or any known alias and supports followed-only filtering', () => {
    const seed = createSeedArchiveState();

    const byAlias = filterPeopleDirectory(seed.people, 'Mbah Sastro');
    expect(byAlias).toHaveLength(1);
    expect(byAlias[0].id).toBe('person-sastro');

    const byAlias2 = filterPeopleDirectory(seed.people, 'Panrita Baso');
    expect(byAlias2).toHaveLength(1);
    expect(byAlias2[0].id).toBe('person-daeng');

    const followedOnly = filterPeopleDirectory(seed.people, '', {
      onlyFollowedIds: ['person-rambu'],
    });
    expect(followedOnly).toHaveLength(1);
    expect(followedOnly[0].id).toBe('person-rambu');
  });

  it('matches videos by personId, canonical name, or alias while excluding archived duplicates', () => {
    const seed = createSeedArchiveState();
    const sastro = seed.people.find((p) => p.id === 'person-sastro')!;

    // Archive the duplicate gamelan copy and add an alias-labeled video appearance
    const modifiedVideos = seed.videos.map((v) => {
      if (v.id === 'vid-gamelan-1984-salinan-wm') {
        return { ...v, archivedDuplicateOf: 'vid-gamelan-1984' };
      }
      if (v.id === 'vid-arsip-cirebon-1988') {
        return {
          ...v,
          faces: [
            {
              ...v.faces[0],
              personId: null,
              personName: 'Mbah Sastro', // alias match!
            },
          ],
        };
      }
      return v;
    });

    const appearances = getVideosForPerson(sastro, modifiedVideos);
    const ids = appearances.map((v) => v.id);
    expect(ids).toContain('vid-gamelan-1984');
    expect(ids).toContain('vid-wayang-1979');
    expect(ids).toContain('vid-karawitan-imogiri-1991');
    expect(ids).toContain('vid-arsip-cirebon-1988'); // matched via alias!
    expect(ids).not.toContain('vid-gamelan-1984-salinan-wm'); // archived duplicate excluded
  });

  it('sorts a person’s videos accurately across all 4 required modes: terpopuler, tanggal-upload, tanggal-kejadian, tahun', () => {
    const seed = createSeedArchiveState();
    const sastro = seed.people.find((p) => p.id === 'person-sastro')!;
    // Exclude duplicate copy for crisp 3-video comparison
    const videos = getVideosForPerson(
      sastro,
      seed.videos.filter((v) => v.id !== 'vid-gamelan-1984-salinan-wm')
    );

    expect(videos).toHaveLength(3);

    // 1. Terpopuler: wayang (42150) > gamelan (24890) > imogiri (11240)
    const byPop = sortPersonVideos(videos, 'terpopuler');
    expect(byPop.map((v) => v.id)).toEqual([
      'vid-wayang-1979',
      'vid-gamelan-1984',
      'vid-karawitan-imogiri-1991',
    ]);

    // 2. Tanggal Unggah: gamelan (2026-11-18) > imogiri (2026-11-02) > wayang (2026-10-25)
    const byUpload = sortPersonVideos(videos, 'tanggal-upload');
    expect(byUpload.map((v) => v.id)).toEqual([
      'vid-gamelan-1984',
      'vid-karawitan-imogiri-1991',
      'vid-wayang-1979',
    ]);

    // 3. Tanggal Kejadian: imogiri (1991-03-22) > gamelan (1984-08-14) > wayang (1979-11-03)
    const byEventDate = sortPersonVideos(videos, 'tanggal-kejadian');
    expect(byEventDate.map((v) => v.id)).toEqual([
      'vid-karawitan-imogiri-1991',
      'vid-gamelan-1984',
      'vid-wayang-1979',
    ]);

    // 4. Tahun: 1991 > 1984 > 1979
    const byYear = sortPersonVideos(videos, 'tahun');
    expect(byYear.map((v) => v.metadata.eventYear)).toEqual([1991, 1984, 1979]);

    const summary = getPersonAppearanceSummary(
      sastro,
      seed.videos.filter((v) => v.id !== 'vid-gamelan-1984-salinan-wm')
    );
    expect(summary.yearSpanLabel).toBe('1979–1991');
    expect(summary.videoCount).toBe(3);
  });
});
