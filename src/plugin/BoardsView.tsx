/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * The open board, or the boards to choose from when none is open.
 *
 * @module plugin/BoardsView
 */

import type { JSX } from 'react';
import { Button, Flash, Spinner, Text } from '@primer/react';
import { ArrowLeftIcon, PlusIcon, ProjectIcon } from '@primer/octicons-react';
import { Box, Card } from '@datalayer/primer-addons';
import { useBoardSessionState } from '../collab/react';
import { BoardView } from '../components/BoardView';
import { BoardRowMenu, entryDetail } from './BoardList';
import {
  beginNewBoard,
  closeBoard,
  currentBoardUser,
  openBoard,
  setOpenCard,
  useBoardsState,
} from './store';

const Opening = ({ problem }: { problem?: string }): JSX.Element =>
  problem ? (
    <Box p={3}>
      <Flash variant="danger">{problem}</Flash>
    </Box>
  ) : (
    <Box display="flex" alignItems="center" gap={2} p={3} color="fg.muted" data-board-opening="">
      <Spinner size="small" />
      <Text sx={{ fontSize: 1 }}>Opening the board…</Text>
    </Box>
  );

export const BoardsView = (): JSX.Element => {
  const { entries, selected, session, openCard, error } = useBoardsState();
  const { spec, problem } = useBoardSessionState(session);
  if (selected) {
    return (
      <Box display="flex" flexDirection="column" height="100%" minHeight={0} data-boards-view="">
        <Box px={3} pt={2}>
          <Button size="small" variant="invisible" leadingVisual={ArrowLeftIcon} onClick={closeBoard}>
            Boards
          </Button>
        </Box>
        {session && spec ? (
          <Box flex="1" minHeight={0}>
            <BoardView session={session} author={currentBoardUser().name} openCard={openCard} onOpenCard={setOpenCard} />
          </Box>
        ) : (
          <Opening problem={problem} />
        )}
      </Box>
    );
  }
  return (
    <Box display="flex" flexDirection="column" gap={3} p={4} data-boards-view="">
      <Box display="flex" alignItems="center" gap={3}>
        <Text as="h2" sx={{ fontSize: 3, fontWeight: 'bold', m: 0, flex: 1 }}>
          Boards
        </Text>
        <Button variant="primary" leadingVisual={PlusIcon} onClick={beginNewBoard}>
          New board
        </Button>
      </Box>
      {error && <Flash variant="danger">{error}</Flash>}
      {entries.length === 0 ? (
        <Card border dashed shadow="none" p={4}>
          <Box display="flex" flexDirection="column" alignItems="center" gap={2} color="fg.muted">
            <ProjectIcon size={24} />
            <Text sx={{ fontSize: 1 }}>No board yet. A board is columns and cards: start one.</Text>
          </Box>
        </Card>
      ) : (
        <Box display="grid" gridTemplateColumns="repeat(auto-fill, minmax(260px, 1fr))" gap={3}>
          {entries.map(entry => (
            <Card
              key={entry.id}
              interactive
              border
              shadow="small"
              p={3}
              role="button"
              tabIndex={0}
              data-boards-entry={entry.id}
              onClick={() => void openBoard(entry.id).catch(() => undefined)}
              onKeyDown={(event: { key: string; target: unknown; currentTarget: unknown }) => {
                if (event.key === 'Enter' && event.target === event.currentTarget) {
                  void openBoard(entry.id).catch(() => undefined);
                }
              }}
            >
              <Box display="flex" alignItems="flex-start" gap={2}>
                <Box color="fg.muted" pt="2px">
                  <ProjectIcon />
                </Box>
                <Box flex="1" minWidth={0}>
                  <Text sx={{ fontSize: 1, fontWeight: 'bold', display: 'block', overflowWrap: 'anywhere' }}>{entry.title}</Text>
                  {entry.description && (
                    <Text sx={{ fontSize: 0, color: 'fg.muted', display: 'block', mt: 1 }}>{entry.description}</Text>
                  )}
                  <Text sx={{ fontSize: 0, color: 'fg.subtle', display: 'block', mt: 2 }}>
                    {entry.columns} column{entry.columns === 1 ? '' : 's'} · {entryDetail(entry)}
                  </Text>
                </Box>
                <Box onClick={(event: { stopPropagation: () => void }) => event.stopPropagation()}>
                  <BoardRowMenu entry={entry} />
                </Box>
              </Box>
            </Card>
          ))}
        </Box>
      )}
    </Box>
  );
};
