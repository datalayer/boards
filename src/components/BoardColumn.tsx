/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * A column of the board: its name, how many cards it holds, its cards from
 * top to bottom, and the place to write a new one.
 *
 * @module components/BoardColumn
 */

import { memo, useState, type DragEvent, type JSX, type KeyboardEvent } from 'react';
import { ActionList, ActionMenu, Button, CounterLabel, IconButton, Text, TextInput, Textarea } from '@primer/react';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  GrabberIcon,
  KebabHorizontalIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
} from '@primer/octicons-react';
import { Box } from '@datalayer/primer-addons';
import type { BoardCollaboration } from '../collab/session';
import type { CardSpec, ColumnSpec } from '../types';
import { CARD_TITLE_MAX, COLUMN_NAME_MAX } from '../spec';
import { BoardCard } from './BoardCard';
import type { Dragged, DropPlace } from './drop';

export type BoardColumnProps = {
  column: ColumnSpec;
  cards: readonly CardSpec[];
  session: BoardCollaboration;
  readOnly: boolean;
  first: boolean;
  last: boolean;
  dragged?: Dragged;
  /** Where the dragged card would land in this column, when it would. */
  dropIndex?: number;
  onOpenCard: (card: string) => void;
  onCreateCard: (column: string, title: string) => void;
  onRename: (column: string, name: string) => void;
  onMove: (column: string, step: 1 | -1) => void;
  onDelete: (column: string) => void;
  onDragStart: (dragged: Dragged, event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  onDragOverCards: (column: string, event: DragEvent<HTMLElement>) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
  onCardKeyDown: (card: string, event: KeyboardEvent<HTMLElement>) => void;
};

/** Where the dragged card would land: a line of the accent colour. */
const DropLine = (): JSX.Element => (
  <Box height={3} borderRadius="full" bg="accent.emphasis" data-board-drop-line="" aria-hidden="true" />
);

const BoardColumnView = ({
  column,
  cards,
  session,
  readOnly,
  first,
  last,
  dragged,
  dropIndex,
  onOpenCard,
  onCreateCard,
  onRename,
  onMove,
  onDelete,
  onDragStart,
  onDragEnd,
  onDragOverCards,
  onDrop,
  onCardKeyDown,
}: BoardColumnProps): JSX.Element => {
  const [renaming, setRenaming] = useState<string | undefined>();
  const [writing, setWriting] = useState<string | undefined>();

  const rename = (): void => {
    const name = renaming?.trim();
    if (name && name !== column.name) {
      onRename(column.id, name);
    }
    setRenaming(undefined);
  };
  const create = (keep: boolean): void => {
    const title = writing?.trim();
    if (title) {
      onCreateCard(column.id, title);
    }
    setWriting(keep && title ? '' : undefined);
  };

  // The line is drawn among the cards that stay: the dragged one is not counted.
  const others = dragged?.kind === 'card' ? cards.filter(each => each.id !== dragged.id) : cards;
  const lineBefore = dropIndex !== undefined && dropIndex < others.length ? others[dropIndex].id : undefined;

  return (
    <Box
      as="section"
      aria-label={`${column.name}, ${cards.length} card${cards.length === 1 ? '' : 's'}`}
      data-board-column=""
      data-board-id={column.id}
      display="flex"
      flexDirection="column"
      flexShrink={0}
      width={296}
      maxHeight="100%"
      bg="canvas.subtle"
      borderRadius="medium"
      border="1px solid"
      borderColor={dropIndex !== undefined ? 'accent.emphasis' : 'border.muted'}
      style={{ opacity: dragged?.kind === 'column' && dragged.id === column.id ? 0.4 : 1 }}
    >
      <Box
        display="flex"
        alignItems="center"
        gap={1}
        px={2}
        pt={2}
        pb={1}
        draggable={!readOnly && renaming === undefined}
        onDragStart={(event: DragEvent<HTMLElement>) => onDragStart({ kind: 'column', id: column.id }, event)}
        onDragEnd={onDragEnd}
        style={{ cursor: readOnly ? undefined : 'grab' }}
      >
        {!readOnly && (
          <Box as="span" display="inline-flex" color="fg.subtle" aria-hidden="true">
            <GrabberIcon size={14} />
          </Box>
        )}
        {renaming !== undefined ? (
          <TextInput
            autoFocus
            block
            size="small"
            aria-label="The column's name"
            value={renaming}
            maxLength={COLUMN_NAME_MAX}
            onChange={event => setRenaming(event.target.value)}
            onBlur={rename}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                rename();
              } else if (event.key === 'Escape') {
                setRenaming(undefined);
              }
            }}
          />
        ) : (
          <>
            <Text
              as="h3"
              sx={{ fontSize: 1, fontWeight: 'bold', m: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              onDoubleClick={readOnly ? undefined : () => setRenaming(column.name)}
            >
              {column.name}
            </Text>
            <CounterLabel>{cards.length}</CounterLabel>
            <Box flex="1" />
          </>
        )}
        {!readOnly && renaming === undefined && (
          <>
            <IconButton
              icon={PlusIcon}
              size="small"
              variant="invisible"
              aria-label={`Add a card to ${column.name}`}
              onClick={() => setWriting('')}
            />
            <ActionMenu>
              <ActionMenu.Anchor>
                <IconButton icon={KebabHorizontalIcon} size="small" variant="invisible" aria-label={`Actions for ${column.name}`} />
              </ActionMenu.Anchor>
              <ActionMenu.Overlay width="small">
                <ActionList>
                  <ActionList.Item onSelect={() => setRenaming(column.name)}>
                    <ActionList.LeadingVisual>
                      <PencilIcon />
                    </ActionList.LeadingVisual>
                    Rename
                  </ActionList.Item>
                  <ActionList.Item disabled={first} onSelect={() => onMove(column.id, -1)}>
                    <ActionList.LeadingVisual>
                      <ArrowLeftIcon />
                    </ActionList.LeadingVisual>
                    Move left
                  </ActionList.Item>
                  <ActionList.Item disabled={last} onSelect={() => onMove(column.id, 1)}>
                    <ActionList.LeadingVisual>
                      <ArrowRightIcon />
                    </ActionList.LeadingVisual>
                    Move right
                  </ActionList.Item>
                  <ActionList.Divider />
                  <ActionList.Item variant="danger" onSelect={() => onDelete(column.id)}>
                    <ActionList.LeadingVisual>
                      <TrashIcon />
                    </ActionList.LeadingVisual>
                    Delete
                  </ActionList.Item>
                </ActionList>
              </ActionMenu.Overlay>
            </ActionMenu>
          </>
        )}
      </Box>
      <Box
        data-board-cards=""
        display="flex"
        flexDirection="column"
        gap={2}
        p={2}
        flex="1"
        minHeight={48}
        overflowY="auto"
        onDragOver={(event: DragEvent<HTMLElement>) => onDragOverCards(column.id, event)}
        onDrop={onDrop}
      >
        {cards.map(card => (
          <Box key={card.id} display="flex" flexDirection="column" gap={2}>
            {lineBefore === card.id && <DropLine />}
            <BoardCard
              card={card}
              session={session}
              readOnly={readOnly}
              dragging={dragged?.kind === 'card' && dragged.id === card.id}
              onOpen={onOpenCard}
              onDragStart={(id, event) => onDragStart({ kind: 'card', id }, event)}
              onDragEnd={onDragEnd}
              onKeyDown={onCardKeyDown}
            />
          </Box>
        ))}
        {dropIndex !== undefined && lineBefore === undefined && <DropLine />}
        {cards.length === 0 && dropIndex === undefined && writing === undefined && (
          <Text sx={{ color: 'fg.subtle', fontSize: 0, textAlign: 'center', py: 2 }}>No card yet</Text>
        )}
        {writing !== undefined && (
          <Box display="flex" flexDirection="column" gap={2}>
            <Textarea
              autoFocus
              block
              rows={2}
              resize="none"
              aria-label={`The title of a new card in ${column.name}`}
              placeholder="What needs to be done?"
              value={writing}
              maxLength={CARD_TITLE_MAX}
              onChange={event => setWriting(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  create(true);
                } else if (event.key === 'Escape') {
                  setWriting(undefined);
                }
              }}
            />
            <Box display="flex" gap={2}>
              <Button size="small" variant="primary" disabled={!writing.trim()} onClick={() => create(false)}>
                Add card
              </Button>
              <Button size="small" variant="invisible" onClick={() => setWriting(undefined)}>
                Cancel
              </Button>
            </Box>
          </Box>
        )}
      </Box>
      {!readOnly && writing === undefined && (
        <Box px={2} pb={2}>
          <Button block size="small" variant="invisible" leadingVisual={PlusIcon} alignContent="start" onClick={() => setWriting('')}>
            Add a card
          </Button>
        </Box>
      )}
    </Box>
  );
};

export const BoardColumn = memo(BoardColumnView);
