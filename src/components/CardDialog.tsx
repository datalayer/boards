/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * A card, open: its title, the column it is in, its description, its tags,
 * who it is assigned to, and what was said about it, with who said it and
 * when. Each field is written into the board as it is left: there is no
 * Save. A description is merged letter by letter with what somebody else
 * types in it.
 *
 * @module components/CardDialog
 */

import { useEffect, useRef, useState, type JSX } from 'react';
import { Button, Dialog, FormControl, RelativeTime, Select, Text, TextInput, Textarea, Token } from '@primer/react';
import { TrashIcon } from '@primer/octicons-react';
import { Box } from '@datalayer/primer-addons';
import type { CardPatch } from '../collab/binding';
import { CARD_TITLE_MAX, LABEL_MAX } from '../spec';
import type { CardSpec, ColumnSpec } from '../types';
import { Initials } from './BoardCard';

export type CardDialogProps = {
  card: CardSpec;
  columns: readonly ColumnSpec[];
  readOnly: boolean;
  onClose: () => void;
  onUpdate: (patch: CardPatch) => void;
  onMove: (column: string) => void;
  onComment: (text: string) => void;
  onDelete: () => void;
};

/** A list of words (tags, people): each removed by its cross, one added with Enter. */
const Labels = ({
  label,
  placeholder,
  values,
  readOnly,
  onChange,
}: {
  label: string;
  placeholder: string;
  values: readonly string[];
  readOnly: boolean;
  onChange: (values: string[]) => void;
}): JSX.Element => {
  const [draft, setDraft] = useState('');
  const add = (): void => {
    const word = draft.trim();
    if (word && !values.includes(word)) {
      onChange([...values, word]);
    }
    setDraft('');
  };
  return (
    <FormControl>
      <FormControl.Label>{label}</FormControl.Label>
      <Box display="flex" flexWrap="wrap" alignItems="center" gap={1}>
        {values.map(value => (
          <Token
            key={value}
            text={value}
            onRemove={readOnly ? undefined : () => onChange(values.filter(each => each !== value))}
          />
        ))}
        {values.length === 0 && readOnly && <Text sx={{ color: 'fg.subtle', fontSize: 0 }}>None</Text>}
        {!readOnly && (
          <TextInput
            size="small"
            aria-label={`Add to ${label.toLowerCase()}`}
            placeholder={placeholder}
            value={draft}
            maxLength={LABEL_MAX}
            onChange={event => setDraft(event.target.value)}
            onBlur={add}
            onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ',') {
                event.preventDefault();
                add();
              }
            }}
            sx={{ width: 140 }}
          />
        )}
      </Box>
    </FormControl>
  );
};

export const CardDialog = ({
  card,
  columns,
  readOnly,
  onClose,
  onUpdate,
  onMove,
  onComment,
  onDelete,
}: CardDialogProps): JSX.Element => {
  const [title, setTitle] = useState(card.title);
  const [description, setDescription] = useState(card.description ?? '');
  const [comment, setComment] = useState('');
  const editing = useRef<'title' | 'description' | undefined>(undefined);
  // What somebody else wrote arrives in a field that is not being typed in.
  useEffect(() => {
    if (editing.current !== 'title') {
      setTitle(card.title);
    }
  }, [card.title]);
  useEffect(() => {
    if (editing.current !== 'description') {
      setDescription(card.description ?? '');
    }
  }, [card.description]);

  const saveTitle = (): void => {
    editing.current = undefined;
    const next = title.trim();
    if (next && next !== card.title) {
      onUpdate({ title: next });
    } else {
      setTitle(card.title);
    }
  };
  const saveDescription = (): void => {
    editing.current = undefined;
    if (description !== (card.description ?? '')) {
      onUpdate({ description });
    }
  };
  const close = (): void => {
    if (!readOnly) {
      saveTitle();
      saveDescription();
    }
    onClose();
  };
  const say = (): void => {
    const text = comment.trim();
    if (text) {
      onComment(text);
      setComment('');
    }
  };
  const comments = card.comments ?? [];

  return (
    <Dialog title={card.title} width="large" onClose={close} aria-label={`Card: ${card.title}`}>
      <Box display="flex" flexDirection="column" gap={3} data-board-card-dialog="">
        <FormControl>
          <FormControl.Label>Title</FormControl.Label>
          <TextInput
            block
            readOnly={readOnly}
            value={title}
            maxLength={CARD_TITLE_MAX}
            onFocus={() => (editing.current = 'title')}
            onChange={event => setTitle(event.target.value)}
            onBlur={saveTitle}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                saveTitle();
              }
            }}
          />
        </FormControl>
        <FormControl>
          <FormControl.Label>Column</FormControl.Label>
          <Select value={card.column} disabled={readOnly} onChange={event => onMove(event.target.value)}>
            {columns.map(column => (
              <Select.Option key={column.id} value={column.id}>
                {column.name}
              </Select.Option>
            ))}
          </Select>
        </FormControl>
        <FormControl>
          <FormControl.Label>Description</FormControl.Label>
          <Textarea
            block
            rows={5}
            resize="vertical"
            readOnly={readOnly}
            placeholder={readOnly ? '' : 'Say more about this card'}
            value={description}
            onFocus={() => (editing.current = 'description')}
            onChange={event => setDescription(event.target.value)}
            onBlur={saveDescription}
          />
        </FormControl>
        <Labels
          label="Tags"
          placeholder="Add a tag"
          values={card.tags ?? []}
          readOnly={readOnly}
          onChange={tags => onUpdate({ tags })}
        />
        <Labels
          label="Assignees"
          placeholder="Add a person"
          values={card.assignees ?? []}
          readOnly={readOnly}
          onChange={assignees => onUpdate({ assignees })}
        />
        <Box display="flex" flexDirection="column" gap={2}>
          <Text as="h4" sx={{ fontSize: 1, fontWeight: 'bold', m: 0 }}>
            Comments{comments.length > 0 ? ` (${comments.length})` : ''}
          </Text>
          {comments.length === 0 && <Text sx={{ color: 'fg.subtle', fontSize: 1 }}>Nobody commented yet.</Text>}
          {comments.map(each => (
            <Box key={each.id} display="flex" gap={2} data-board-comment="">
              <Initials name={each.author} />
              <Box flex="1" minWidth={0}>
                <Box display="flex" alignItems="baseline" gap={2}>
                  <Text sx={{ fontSize: 1, fontWeight: 'bold' }}>{each.author}</Text>
                  <Text sx={{ fontSize: 0, color: 'fg.muted' }}>
                    <RelativeTime date={new Date(each.at)} />
                  </Text>
                </Box>
                <Text as="p" sx={{ fontSize: 1, m: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {each.text}
                </Text>
              </Box>
            </Box>
          ))}
          {!readOnly && (
            <Box display="flex" flexDirection="column" gap={2}>
              <Textarea
                block
                rows={2}
                resize="vertical"
                aria-label="Your comment"
                placeholder="Write a comment"
                value={comment}
                onChange={event => setComment(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault();
                    say();
                  }
                }}
              />
              <Box display="flex" justifyContent="space-between">
                <Button variant="danger" leadingVisual={TrashIcon} onClick={onDelete}>
                  Delete card
                </Button>
                <Button variant="primary" disabled={!comment.trim()} onClick={say}>
                  Comment
                </Button>
              </Box>
            </Box>
          )}
        </Box>
      </Box>
    </Dialog>
  );
};
