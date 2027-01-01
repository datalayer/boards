/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * A board, drawn: its title, the people on it, its columns side by side and
 * their cards, which are dragged from one column to another or along their
 * own, with the pointer or with the keys.
 *
 * It is given the session of the board's room and changes the board through
 * its binding, by ids: a card dropped is one move in the document, whatever
 * the size of the board.
 *
 * ## The keys
 *
 * On a card: `Enter` opens it; the arrows go to the next card; `Alt` with
 * an arrow moves the card (left and right to the next column, up and down
 * along its own). Each move is said to a screen reader.
 *
 * @module components/BoardView
 */

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type JSX, type KeyboardEvent, type ReactNode } from 'react';
import { Button, Dialog, FormControl, IconButton, Select, Text, TextInput, Textarea } from '@primer/react';
import { PlusIcon } from '@primer/octicons-react';
import { RedoIcon, UndoIcon } from '@datalayer/icons-react';
import { Box } from '@datalayer/primer-addons';
import { BoardCollaborators } from '../collab/BoardCollaborators';
import { BoardCollaborationContext, useBoardPresence, useBoardSessionState } from '../collab/react';
import type { BoardCollaboration } from '../collab/session';
import { COLUMN_NAME_MAX, TITLE_MAX, columnIdFor, newCardId, newCommentId, now } from '../spec';
import type { CardSpec, ColumnSpec } from '../types';
import { BoardColumn } from './BoardColumn';
import { CardDialog } from './CardDialog';
import { indexAt, keyFocus, keyMove, middlesOf, nearestAt, type Dragged, type DropPlace } from './drop';

const CARD_TYPE = 'application/x-datalayer-board-card';
const COLUMN_TYPE = 'application/x-datalayer-board-column';
const NO_CARDS: readonly CardSpec[] = Object.freeze([]);

export type BoardViewProps = {
  /** The session of the board's room: `useBoardCollaboration(source).session`. */
  session: BoardCollaboration;
  /** Who writes the comments made here. */
  author?: string;
  /** The card that is open, when the host says which; else the board keeps it. */
  openCard?: string | null;
  onOpenCard?: (card: string | null) => void;
  /** Draw the title, the people and the history above the columns. Default true. */
  header?: boolean;
  /** What the host adds at the end of the header: its own buttons (Share, Save). */
  actions?: ReactNode;
};

/** The cards of each column, top to bottom. A column whose cards did not change keeps its array. */
const useCardsByColumn = (
  columns: readonly ColumnSpec[],
  cards: readonly CardSpec[],
): ReadonlyMap<string, readonly CardSpec[]> => {
  const previous = useRef<ReadonlyMap<string, readonly CardSpec[]>>(new Map());
  return useMemo(() => {
    const next = new Map<string, CardSpec[]>(columns.map(column => [column.id, []]));
    for (const card of cards) {
      next.get(card.column)?.push(card);
    }
    const kept = new Map<string, readonly CardSpec[]>();
    for (const [column, held] of next) {
      const was = previous.current.get(column);
      kept.set(column, was && was.length === held.length && held.every((each, at) => each === was[at]) ? was : held);
    }
    previous.current = kept;
    return kept;
  }, [columns, cards]);
};

export const BoardView = ({ session, author = 'Me', openCard, onOpenCard, header = true, actions }: BoardViewProps): JSX.Element | null => {
  const { spec, readOnly, canUndo, canRedo } = useBoardSessionState(session);
  const binding = session.binding;
  const [ownOpen, setOwnOpen] = useState<string | null>(null);
  const open = openCard !== undefined ? openCard : ownOpen;
  const setOpen = useCallback(
    (card: string | null): void => {
      setOwnOpen(card);
      onOpenCard?.(card);
    },
    [onOpenCard],
  );
  useBoardPresence(session, open);

  const [dragged, setDragged] = useState<Dragged | undefined>();
  const [drop, setDrop] = useState<DropPlace | undefined>();
  const [said, setSaid] = useState('');
  const [editing, setEditing] = useState<{ title: string; description: string } | undefined>();
  const [adding, setAdding] = useState<string | undefined>();
  const [deleting, setDeleting] = useState<{ column: string; to: string } | undefined>();
  const focusNext = useRef<string | undefined>(undefined);
  const root = useRef<HTMLDivElement | null>(null);

  const columns = spec?.columns ?? [];
  const cards = spec?.cards ?? [];
  const byColumn = useCardsByColumn(columns, cards);

  // A card moved with the keys is another element after the move: the focus follows it.
  useEffect(() => {
    const id = focusNext.current;
    if (id) {
      focusNext.current = undefined;
      root.current?.querySelector<HTMLElement>(`[data-board-card][data-board-id="${id}"]`)?.focus();
    }
  });

  const latest = useRef({ spec, byColumn, dragged, drop });
  latest.current = { spec, byColumn, dragged, drop };

  const endDrag = useCallback((): void => {
    setDragged(undefined);
    setDrop(undefined);
  }, []);

  const startDrag = useCallback((what: Dragged, event: DragEvent<HTMLElement>): void => {
    // A card dragged inside a column's header is the card's own drag.
    event.stopPropagation();
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(what.kind === 'card' ? CARD_TYPE : COLUMN_TYPE, what.id);
    event.dataTransfer.setData('text/plain', what.id);
    setDragged(what);
  }, []);

  // A card lands in the column under the pointer, or the nearest one, over the whole height of the board:
  // the column's name, the place to add a card and the ground below are as good as its cards.
  const placeOf = (what: Dragged, board: Element, event: DragEvent<HTMLElement>): DropPlace | undefined => {
    if (what.kind === 'column') {
      return { index: indexAt(middlesOf(board, '[data-board-column]', what.id, 'x'), event.clientX) };
    }
    const held = [...board.querySelectorAll('[data-board-column]')];
    const spans = held.map(each => {
      const box = each.getBoundingClientRect();
      return { start: box.left, end: box.right };
    });
    const over = held[nearestAt(spans, event.clientX)];
    const column = over?.getAttribute('data-board-id');
    return column ? { column, index: indexAt(middlesOf(over, '[data-board-card]', what.id, 'y'), event.clientY) } : undefined;
  };

  const overBoard = (event: DragEvent<HTMLElement>): void => {
    const what = latest.current.dragged;
    const place = what && placeOf(what, event.currentTarget, event);
    if (!place) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const was = latest.current.drop;
    if (!was || was.column !== place.column || was.index !== place.index) {
      setDrop(place);
    }
  };

  const dropped = useCallback(
    (event: DragEvent<HTMLElement>): void => {
      const { dragged: what, drop: where } = latest.current;
      if (!what || !where) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (what.kind === 'card' && where.column !== undefined) {
        binding.moveCard(what.id, where.column, where.index);
      } else if (what.kind === 'column' && where.column === undefined) {
        binding.moveColumn(what.id, where.index);
      }
      endDrag();
    },
    [binding, endDrag],
  );

  const cardKey = useCallback(
    (id: string, event: KeyboardEvent<HTMLElement>): void => {
      if (event.target !== event.currentTarget) {
        return;
      }
      const board = latest.current.spec;
      if (!board) {
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        setOpen(id);
        return;
      }
      const held = latest.current.byColumn;
      const card = board.cards.find(each => each.id === id);
      if (!card) {
        return;
      }
      const column = board.columns.findIndex(each => each.id === card.column);
      const index = (held.get(card.column) ?? NO_CARDS).findIndex(each => each.id === id);
      const counts = board.columns.map(each => held.get(each.id)?.length ?? 0);
      if (event.altKey) {
        const to = binding.readOnly ? undefined : keyMove(event.key, { column, index }, counts);
        if (to) {
          event.preventDefault();
          const target = board.columns[to.column];
          binding.moveCard(id, target.id, to.index);
          focusNext.current = id;
          const count = counts[to.column] + (to.column === column ? 0 : 1);
          setSaid(`${card.title} moved to ${target.name}, position ${to.index + 1} of ${count}.`);
        }
        return;
      }
      const to = keyFocus(event.key, { column, index }, counts);
      if (to) {
        event.preventDefault();
        const next = held.get(board.columns[to.column].id)?.[to.index];
        if (next) {
          root.current?.querySelector<HTMLElement>(`[data-board-card][data-board-id="${next.id}"]`)?.focus();
        }
      }
    },
    [binding, setOpen],
  );

  const createCard = useCallback(
    (column: string, title: string): void => binding.createCard(column, { id: newCardId(), title }),
    [binding],
  );
  const renameColumn = useCallback((column: string, name: string): void => binding.renameColumn(column, name), [binding]);
  const moveColumn = useCallback(
    (column: string, step: 1 | -1): void => {
      const at = latest.current.spec?.columns.findIndex(each => each.id === column) ?? -1;
      if (at >= 0) {
        binding.moveColumn(column, at + step);
      }
    },
    [binding],
  );
  const deleteColumn = useCallback(
    (column: string): void => {
      const board = latest.current.spec;
      if (!board) {
        return;
      }
      if ((latest.current.byColumn.get(column)?.length ?? 0) === 0) {
        binding.deleteColumn(column);
        return;
      }
      // It holds cards: where they go is asked.
      setDeleting({ column, to: board.columns.find(each => each.id !== column)?.id ?? '' });
    },
    [binding],
  );

  if (!spec) {
    return null;
  }

  const addColumn = (): void => {
    const name = adding?.trim();
    if (name) {
      binding.addColumn({ id: columnIdFor(name, new Set(columns.map(each => each.id))), name });
    }
    setAdding(undefined);
  };
  const saveBoard = (): void => {
    if (editing) {
      const title = editing.title.trim();
      binding.updateBoard({ title: title || spec.board.title, description: editing.description.trim() });
    }
    setEditing(undefined);
  };

  const opened = open ? cards.find(each => each.id === open) : undefined;
  const doomed = deleting ? columns.find(each => each.id === deleting.column) : undefined;
  // The line between two columns, drawn before the column that would follow the dragged one.
  const others = dragged?.kind === 'column' ? columns.filter(each => each.id !== dragged.id) : columns;
  const columnLine = dragged?.kind === 'column' && drop && drop.column === undefined ? drop.index : undefined;
  const lineBeforeColumn = columnLine !== undefined && columnLine < others.length ? others[columnLine].id : undefined;
  const ColumnLine = (): JSX.Element => (
    <Box width={3} flexShrink={0} borderRadius="full" bg="accent.emphasis" aria-hidden="true" />
  );

  return (
    <BoardCollaborationContext.Provider value={session}>
      <Box ref={root} display="flex" flexDirection="column" height="100%" minHeight={0} data-board="" color="fg.default">
        {header && (
          <Box display="flex" alignItems="center" gap={3} px={3} pt={3} pb={2} data-board-header="">
            <Box flex="1" minWidth={0}>
              <Text
                as="h2"
                sx={{ fontSize: 3, fontWeight: 'bold', m: 0, overflowWrap: 'anywhere', cursor: readOnly ? undefined : 'text' }}
                title={readOnly ? undefined : 'Change the title and the description'}
                onClick={readOnly ? undefined : () => setEditing({ title: spec.board.title, description: spec.board.description ?? '' })}
              >
                {spec.board.title}
              </Text>
              {spec.board.description && (
                <Text as="p" sx={{ fontSize: 1, color: 'fg.muted', m: 0, mt: 1, whiteSpace: 'pre-wrap' }}>
                  {spec.board.description}
                </Text>
              )}
            </Box>
            {!readOnly && (
              <Box display="flex" alignItems="center" gap={1} data-board-history="">
                <IconButton icon={UndoIcon} variant="invisible" aria-label="Undo" disabled={!canUndo} onClick={() => session.undo()} />
                <IconButton icon={RedoIcon} variant="invisible" aria-label="Redo" disabled={!canRedo} onClick={() => session.redo()} />
              </Box>
            )}
            {/* Who else is on the board, just before what the host adds: the people, then its buttons, end the header. */}
            <BoardCollaborators onGo={setOpen} />
            {actions && (
              <Box display="flex" alignItems="center" gap={1} data-board-actions="">
                {actions}
              </Box>
            )}
          </Box>
        )}
        <Box
          display="flex"
          alignItems="flex-start"
          gap={3}
          px={3}
          pb={3}
          pt={header ? 1 : 3}
          flex="1"
          minHeight={0}
          overflowX="auto"
          data-board-columns=""
          onDragOver={overBoard}
          onDrop={dropped}
        >
          {columns.map((column, at) => (
            <Box key={column.id} display="flex" gap={3} maxHeight="100%" flexShrink={0}>
              {lineBeforeColumn === column.id && <ColumnLine />}
              <BoardColumn
                column={column}
                cards={byColumn.get(column.id) ?? NO_CARDS}
                session={session}
                readOnly={readOnly}
                first={at === 0}
                last={at === columns.length - 1}
                dragged={dragged}
                dropIndex={dragged?.kind === 'card' && drop?.column === column.id ? drop.index : undefined}
                onOpenCard={setOpen}
                onCreateCard={createCard}
                onRename={renameColumn}
                onMove={moveColumn}
                onDelete={deleteColumn}
                onDragStart={startDrag}
                onDragEnd={endDrag}
                onCardKeyDown={cardKey}
              />
            </Box>
          ))}
          {columnLine !== undefined && lineBeforeColumn === undefined && <ColumnLine />}
          {!readOnly &&
            (adding !== undefined ? (
              <Box display="flex" flexDirection="column" gap={2} width={296} flexShrink={0} p={2} bg="canvas.subtle" borderRadius="medium">
                <TextInput
                  autoFocus
                  block
                  aria-label="The name of a new column"
                  placeholder="Column name"
                  value={adding}
                  maxLength={COLUMN_NAME_MAX}
                  onChange={event => setAdding(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter') {
                      addColumn();
                    } else if (event.key === 'Escape') {
                      setAdding(undefined);
                    }
                  }}
                />
                <Box display="flex" gap={2}>
                  <Button size="small" variant="primary" disabled={!adding.trim()} onClick={addColumn}>
                    Add column
                  </Button>
                  <Button size="small" variant="invisible" onClick={() => setAdding(undefined)}>
                    Cancel
                  </Button>
                </Box>
              </Box>
            ) : (
              <Box flexShrink={0}>
                <Button variant="invisible" leadingVisual={PlusIcon} onClick={() => setAdding('')}>
                  Add a column
                </Button>
              </Box>
            ))}
        </Box>
        <Box
          aria-live="polite"
          role="status"
          position="absolute"
          width={1}
          height={1}
          overflow="hidden"
          style={{ clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}
        >
          {said}
        </Box>
        {opened && (
          <CardDialog
            key={opened.id}
            card={opened}
            columns={columns}
            readOnly={readOnly}
            onClose={() => setOpen(null)}
            onUpdate={patch => binding.updateCard(opened.id, patch)}
            onMove={column => binding.moveCard(opened.id, column)}
            onComment={text => binding.addComment(opened.id, { id: newCommentId(), author, at: now(), text })}
            onDelete={() => {
              setOpen(null);
              binding.deleteCard(opened.id);
            }}
          />
        )}
        {editing && (
          <Dialog
            title="Board"
            onClose={() => setEditing(undefined)}
            footerButtons={[
              { buttonType: 'default', content: 'Cancel', onClick: () => setEditing(undefined) },
              { buttonType: 'primary', content: 'Save', onClick: saveBoard, disabled: !editing.title.trim() },
            ]}
          >
            <Box display="flex" flexDirection="column" gap={3}>
              <FormControl>
                <FormControl.Label>Title</FormControl.Label>
                <TextInput
                  block
                  autoFocus
                  value={editing.title}
                  maxLength={TITLE_MAX}
                  onChange={event => setEditing({ ...editing, title: event.target.value })}
                />
              </FormControl>
              <FormControl>
                <FormControl.Label>Description</FormControl.Label>
                <Textarea
                  block
                  rows={3}
                  value={editing.description}
                  onChange={event => setEditing({ ...editing, description: event.target.value })}
                />
              </FormControl>
            </Box>
          </Dialog>
        )}
        {deleting && doomed && (
          <Dialog
            title={`Delete ${doomed.name}`}
            onClose={() => setDeleting(undefined)}
            footerButtons={[
              { buttonType: 'default', content: 'Cancel', onClick: () => setDeleting(undefined) },
              {
                buttonType: 'danger',
                content: deleting.to ? 'Delete the column' : 'Delete the column and its cards',
                onClick: () => {
                  binding.deleteColumn(deleting.column, deleting.to || undefined);
                  setDeleting(undefined);
                },
              },
            ]}
          >
            <FormControl>
              <FormControl.Label>Its cards</FormControl.Label>
              <Select value={deleting.to} onChange={event => setDeleting({ ...deleting, to: event.target.value })}>
                {columns
                  .filter(each => each.id !== deleting.column)
                  .map(each => (
                    <Select.Option key={each.id} value={each.id}>
                      Move to {each.name}
                    </Select.Option>
                  ))}
                <Select.Option value="">Delete them too</Select.Option>
              </Select>
            </FormControl>
          </Dialog>
        )}
      </Box>
    </BoardCollaborationContext.Provider>
  );
};

export default BoardView;
