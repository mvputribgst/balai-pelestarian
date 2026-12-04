// @vitest-environment jsdom
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createSeedArchiveState } from '../../data/seedData';
import { PeopleView } from '../PeopleView';
import { archiveApi } from '../../lib/api';

describe('PeopleView Directory & Person Profile', () => {
  it('searches people by alias and opens person profile', async () => {
    const seed = createSeedArchiveState();
    const onSelectPerson = vi.fn();
    const user = userEvent.setup();

    render(
      <PeopleView
        people={seed.people}
        videos={seed.videos}
        channels={seed.channels}
        interactions={seed.interactions}
        selectedPersonId={null}
        onSelectPerson={onSelectPerson}
        onSelectVideo={vi.fn()}
        onOpenChannels={vi.fn()}
        onPeopleUpdated={vi.fn()}
      />
    );

    const searchInput = screen.getByLabelText(/Cari tokoh berdasarkan nama, alias/i);
    await user.type(searchInput, 'Mbah Sastro');

    expect(screen.getByText('Ki Sastro Wijoyo')).toBeInTheDocument();
    expect(screen.queryByText('Mama Rambu Kahi')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Buka Halaman Tokoh/i }));
    expect(onSelectPerson).toHaveBeenCalledWith('person-sastro');
  });

  it('renders person profile with bio, aliases, follow button, and all 4 video sort tabs', async () => {
    const seed = createSeedArchiveState();
    const onPeopleUpdated = vi.fn();
    const user = userEvent.setup();

    const followSpy = vi.spyOn(archiveApi, 'toggleFollowPerson').mockResolvedValueOnce({
      person: { ...seed.people[0], followersCount: 3421 },
      people: seed.people,
      interactions: {
        ...seed.interactions,
        followedPersonIds: ['person-rambu', 'person-sastro'],
      },
    });

    const aliasSpy = vi.spyOn(archiveApi, 'updatePersonProfile').mockResolvedValueOnce({
      person: {
        ...seed.people[0],
        aliases: [...(seed.people[0].aliases ?? []), 'Eyang Sastro'],
      },
      people: seed.people,
    });

    render(
      <PeopleView
        people={seed.people}
        videos={seed.videos.filter((v) => v.id !== 'vid-gamelan-1984-salinan-wm')}
        channels={seed.channels}
        interactions={seed.interactions}
        userRole="contributor"
        selectedPersonId="person-sastro"
        onSelectPerson={vi.fn()}
        onSelectVideo={vi.fn()}
        onOpenChannels={vi.fn()}
        onPeopleUpdated={onPeopleUpdated}
      />
    );

    expect(screen.getByRole('heading', { name: 'Ki Sastro Wijoyo' })).toBeInTheDocument();
    expect(screen.getByText('Mbah Sastro')).toBeInTheDocument();

    // Check all 4 required sort tabs exist & switch cleanly
    const tabPop = screen.getByRole('tab', { name: 'Terpopuler' });
    const tabUpload = screen.getByRole('tab', { name: 'Tanggal Unggah' });
    const tabEvent = screen.getByRole('tab', { name: 'Tanggal Kejadian' });
    const tabYear = screen.getByRole('tab', { name: 'Tahun' });

    expect(tabPop).toHaveAttribute('aria-selected', 'true');
    await user.click(tabUpload);
    expect(tabUpload).toHaveAttribute('aria-selected', 'true');
    await user.click(tabEvent);
    expect(tabEvent).toHaveAttribute('aria-selected', 'true');
    await user.click(tabYear);
    expect(tabYear).toHaveAttribute('aria-selected', 'true');

    // Follow person independently of channel
    await user.click(screen.getByRole('button', { name: /Ikuti Tokoh/i }));
    expect(followSpy).toHaveBeenCalledWith('person-sastro');

    // Add a new alias
    await user.type(screen.getByLabelText(/Tambah nama alias tokoh/i), 'Eyang Sastro');
    await user.click(screen.getByRole('button', { name: /Tambah Alias/i }));
    expect(aliasSpy).toHaveBeenCalledWith('person-sastro', { addAlias: 'Eyang Sastro' });

    followSpy.mockRestore();
    aliasSpy.mockRestore();
  });

  it('hides bio/alias editing controls for viewer role while keeping follow and sorting active', () => {
    const seed = createSeedArchiveState();
    render(
      <PeopleView
        people={seed.people}
        videos={seed.videos}
        channels={seed.channels}
        interactions={seed.interactions}
        userRole="viewer"
        selectedPersonId="person-sastro"
        onSelectPerson={vi.fn()}
        onSelectVideo={vi.fn()}
        onOpenChannels={vi.fn()}
        onOpenRoleAccess={vi.fn()}
        onPeopleUpdated={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: /Ikuti Tokoh/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sunting Profil/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Tambah Alias/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Masuk sebagai Kontributor/i })).toBeInTheDocument();
  });
});
