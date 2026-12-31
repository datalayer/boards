/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * The boards, as a list for a sidebar: the open one marked, a press opens
 * another, a button starts a new one, and each row can be deleted.
 *
 * @module plugin/BoardList
 */

import type { JSX } from 'react';
import { ActionList, ActionMenu, Button, Flash, IconButton, Text } from '@primer/react';
import { KebabHorizontalIcon, PlusIcon, ProjectIcon, TrashIcon } from '@primer/octicons-react';
import { Box } from '@datalayer/primer-addons';
import { beginDelete, beginNewBoard, dismissBoardsError, openBoard, useBoardsState, type BoardEntry } from './store';

/** What a row says under the title: where the board is, and how much it holds. */
export const entryDetail = (entry: BoardEntry): string => {
  const cards = `${entry.cards} card${entry.cards === 1 ? '' : 's'}`;
  return entry.source === 'space' && entry.space ? `${entry.space} · ${cards}` : cards;
};

export const BoardList = (): JSX.Element => {
  const { entries, selected, error } = useBoardsState();
  return (
    <Box display="flex" flexDirection="column" gap={2} p={2} data-boards-list="">
      <Box display="flex" alignItems="center" justifyContent="space-between" px={2}>
        <Text sx={{ fontSize: 1, fontWeight: 'bold' }}>Boards</Text>
        <Button size="small" leadingVisual={PlusIcon} onClick={beginNewBoard}>
          New board
        </Button>
      </Box>
      {error && (
        <Flash variant="danger" sx={{ fontSize: 0 }} onClick={dismissBoardsError}>
          {error}
        </Flash>
      )}
      {entries.length === 0 ? (
        <Text sx={{ color: 'fg.muted', fontSize: 1, px: 2 }}>No board yet. Start one with New board.</Text>
      ) : (
        <ActionList aria-label="Boards">
          {entries.map(entry => (
            <ActionList.Item
              key={entry.id}
              active={entry.id === selected}
              onSelect={() => void openBoard(entry.id).catch(() => undefined)}
            >
              <ActionList.LeadingVisual>
                <ProjectIcon />
              </ActionList.LeadingVisual>
              {entry.title}
              <ActionList.Description variant="block">{entryDetail(entry)}</ActionList.Description>
              <ActionList.TrailingAction label={`Delete ${entry.title}`} icon={TrashIcon} onClick={() => beginDelete(entry.id)} />
            </ActionList.Item>
          ))}
        </ActionList>
      )}
    </Box>
  );
};

/** The same actions for a row drawn elsewhere: a menu. */
export const BoardRowMenu = ({ entry }: { entry: BoardEntry }): JSX.Element => (
  <ActionMenu>
    <ActionMenu.Anchor>
      <IconButton icon={KebabHorizontalIcon} size="small" variant="invisible" aria-label={`Actions for ${entry.title}`} />
    </ActionMenu.Anchor>
    <ActionMenu.Overlay width="small">
      <ActionList>
        <ActionList.Item variant="danger" onSelect={() => beginDelete(entry.id)}>
          <ActionList.LeadingVisual>
            <TrashIcon />
          </ActionList.LeadingVisual>
          Delete
        </ActionList.Item>
      </ActionList>
    </ActionMenu.Overlay>
  </ActionMenu>
);
