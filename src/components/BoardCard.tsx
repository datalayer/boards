/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * A card on the board: its title, its tags, who it is assigned to, how many
 * comments it has, and who else has it open.
 *
 * Drawn again only when the card itself changed (the board hands every card
 * nobody touched as the same object) or when somebody opens or leaves it.
 *
 * @module components/BoardCard
 */

import { memo, type DragEvent, type JSX, type KeyboardEvent } from 'react';
import { Label, Text } from '@primer/react';
import { CommentIcon, NoteIcon } from '@primer/octicons-react';
import { Box, Card } from '@datalayer/primer-addons';
import type { BoardCollaboration } from '../collab/session';
import { useCardCollaborators } from '../collab/react';
import type { CardSpec } from '../types';
import { initialsOf, tagVariant } from './drop';

export type BoardCardProps = {
  card: CardSpec;
  session: BoardCollaboration;
  readOnly: boolean;
  /** The card is the one being dragged. */
  dragging: boolean;
  onOpen: (card: string) => void;
  onDragStart: (card: string, event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  onKeyDown: (card: string, event: KeyboardEvent<HTMLElement>) => void;
};

/** A person, as a small disc with their letters. */
export const Initials = ({ name, color }: { name: string; color?: string }): JSX.Element => (
  <Box
    as="span"
    title={name}
    aria-label={name}
    display="inline-flex"
    alignItems="center"
    justifyContent="center"
    width={22}
    height={22}
    borderRadius="full"
    fontSize="10px"
    fontWeight="bold"
    flexShrink={0}
    style={{
      background: color ?? 'var(--bgColor-neutral-muted)',
      color: color ? 'var(--fgColor-onEmphasis)' : 'var(--fgColor-default)',
      boxShadow: '0 0 0 2px var(--bgColor-default)',
    }}
  >
    {initialsOf(name)}
  </Box>
);

const BoardCardView = ({
  card,
  session,
  readOnly,
  dragging,
  onOpen,
  onDragStart,
  onDragEnd,
  onKeyDown,
}: BoardCardProps): JSX.Element => {
  const people = useCardCollaborators(session, card.id);
  const comments = card.comments?.length ?? 0;
  const here = people[0];
  return (
    <Card
      interactive
      border
      shadow="small"
      rounded="medium"
      p={2}
      role="button"
      tabIndex={0}
      aria-label={`${card.title}. ${comments} comment${comments === 1 ? '' : 's'}.`}
      aria-roledescription={readOnly ? undefined : 'Card that can be moved'}
      data-board-card=""
      data-board-id={card.id}
      draggable={!readOnly}
      onClick={() => onOpen(card.id)}
      onDragStart={(event: DragEvent<HTMLElement>) => onDragStart(card.id, event)}
      onDragEnd={onDragEnd}
      onKeyDown={(event: KeyboardEvent<HTMLElement>) => onKeyDown(card.id, event)}
      style={{
        opacity: dragging ? 0.4 : 1,
        cursor: readOnly ? 'pointer' : 'grab',
        // Somebody else has it open: their colour around it.
        outline: here ? `2px solid ${here.color}` : undefined,
        outlineOffset: here ? 1 : undefined,
      }}
    >
      <Box display="flex" flexDirection="column" gap={2}>
        <Text sx={{ fontSize: 1, fontWeight: 'semibold', lineHeight: 1.35, overflowWrap: 'anywhere' }}>{card.title}</Text>
        {card.tags && card.tags.length > 0 && (
          <Box display="flex" flexWrap="wrap" gap={1}>
            {card.tags.map(tag => (
              <Label key={tag} variant={tagVariant(tag)} size="small">
                {tag}
              </Label>
            ))}
          </Box>
        )}
        {(card.description || comments > 0 || (card.assignees?.length ?? 0) > 0 || people.length > 0) && (
          <Box display="flex" alignItems="center" gap={2} color="fg.muted" fontSize={0} minHeight={22}>
            {card.description && (
              <Box as="span" display="inline-flex" title="This card has a description">
                <NoteIcon size={14} />
              </Box>
            )}
            {comments > 0 && (
              <Box as="span" display="inline-flex" alignItems="center" gap={1}>
                <CommentIcon size={14} />
                {comments}
              </Box>
            )}
            <Box flex="1" />
            {people.map(each => (
              <Box
                key={each.id}
                as="span"
                title={`${each.name} has this card open`}
                width={8}
                height={8}
                borderRadius="full"
                style={{ background: each.color }}
              />
            ))}
            {card.assignees && card.assignees.length > 0 && (
              <Box display="inline-flex" style={{ gap: 2 }}>
                {card.assignees.slice(0, 3).map(name => (
                  <Initials key={name} name={name} />
                ))}
                {card.assignees.length > 3 && <Text sx={{ fontSize: 0 }}>+{card.assignees.length - 3}</Text>}
              </Box>
            )}
          </Box>
        )}
      </Box>
    </Card>
  );
};

export const BoardCard = memo(BoardCardView);
