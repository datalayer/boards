/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * The dialogs of the boards plugin: a new board, and the question before a
 * board is deleted.
 *
 * @module plugin/BoardDialogs
 */

import { useState, type JSX } from 'react';
import { Dialog, Flash, FormControl, Text, TextInput } from '@primer/react';
import { Box } from '@datalayer/primer-addons';
import { TITLE_MAX, slugOf } from '../spec';
import { cancelDelete, cancelNewBoard, createBoard, removeBoard, useBoardsState } from './store';

export const NewBoardDialog = (): JSX.Element => {
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState<string | undefined>();
  const [problem, setProblem] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const address = slug ?? slugOf(title);
  const submit = (): void => {
    setBusy(true);
    createBoard({ title, slug: address }).catch(error => {
      setBusy(false);
      setProblem(error instanceof Error ? error.message : String(error));
    });
  };
  return (
    <Dialog
      title="New board"
      subtitle="It starts with three columns: To do, In progress and Done."
      onClose={cancelNewBoard}
      footerButtons={[
        { buttonType: 'default', content: 'Cancel', onClick: cancelNewBoard },
        { buttonType: 'primary', content: 'Create', onClick: submit, disabled: busy || !title.trim() || !address },
      ]}
    >
      <Box display="flex" flexDirection="column" gap={3}>
        {problem && <Flash variant="danger">{problem}</Flash>}
        <FormControl required>
          <FormControl.Label>Title</FormControl.Label>
          <TextInput
            block
            autoFocus
            value={title}
            maxLength={TITLE_MAX}
            onChange={event => setTitle(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && title.trim() && address && !busy) {
                submit();
              }
            }}
          />
        </FormControl>
        <FormControl>
          <FormControl.Label>Address</FormControl.Label>
          <TextInput block value={address} onChange={event => setSlug(event.target.value)} />
          <FormControl.Caption>The short name in the board's address: lowercase letters, digits and dashes.</FormControl.Caption>
        </FormControl>
      </Box>
    </Dialog>
  );
};

export const DeleteBoardDialog = ({ id }: { id: string }): JSX.Element => {
  const { entries } = useBoardsState();
  const entry = entries.find(each => each.id === id);
  const [problem, setProblem] = useState<string | undefined>();
  return (
    <Dialog
      title="Delete this board?"
      onClose={cancelDelete}
      footerButtons={[
        { buttonType: 'default', content: 'Cancel', onClick: cancelDelete },
        {
          buttonType: 'danger',
          content: 'Delete',
          onClick: () => void removeBoard(id).catch(error => setProblem(error instanceof Error ? error.message : String(error))),
        },
      ]}
    >
      {problem && <Flash variant="danger">{problem}</Flash>}
      <Text sx={{ fontSize: 1 }}>
        {entry?.title ?? id} and its cards are removed{entry?.source === 'space' ? ' from this list; its space keeps it' : ''}. This cannot be undone.
      </Text>
    </Dialog>
  );
};

export const BoardDialogs = (): JSX.Element | null => {
  const { creating, deleting } = useBoardsState();
  if (creating) {
    return <NewBoardDialog />;
  }
  if (deleting) {
    return <DeleteBoardDialog key={deleting} id={deleting} />;
  }
  return null;
};
