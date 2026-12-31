/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * The binding of a board to a Loro document: the board in memory is a plain,
 * immutable `BoardSpec`; in the document it is a tree whose moves converge.
 *
 * ## The schema (kind `board`, schema 1)
 *
 * Two root containers:
 *
 * - `meta`, a LoroMap: `{ kind: 'board', schema: 1 }`, written by whoever
 *   seeds the room.
 * - `board`, a LoroTree with fractional indexes, three levels deep:
 *   - one root node, the board. Its data map: `title` (a plain text) and
 *     `description` (a LoroText).
 *   - the root's children are the columns, left to right. A column's data
 *     map: `id` and `name`, plain texts.
 *   - a column's children are its cards, top to bottom. A card's data map:
 *     `id` and `title` (plain texts), `description` (a LoroText), `tags` and
 *     `assignees` (plain lists, written whole), `comments` (a LoroList of
 *     plain maps `{id, author, at, text}`). `description` and `comments` are
 *     made with the card, so that two people who write the first comment in
 *     the same instant write into the same list.
 *
 * Two people who seed one empty room in the same instant each make a root:
 * the board is then the root with the lowest id (lowest peer, then lowest
 * counter), the same for everybody; the others are ignored by every reader
 * and deleted by whoever may write.
 *
 * ## What each change costs
 *
 * | change                                   | operations                    |
 * | ---------------------------------------- | ----------------------------- |
 * | a card moved, in its column or to another | one tree move                 |
 * | a column moved, with its cards           | one tree move                 |
 * | a comment added                          | one element appended          |
 * | a title, a name, the tags, the assignees | one map entry                 |
 * | a description edited                     | the letters that changed      |
 * | a card deleted, a column deleted         | one tree delete               |
 * | a card created                           | one node, and its fields      |
 *
 * Nothing rewrites the board. One Loro commit per change.
 *
 * What merges: two people who move the same card end with it in one place,
 * the same for both; comments added by two people are both kept; typing in
 * one description merges. Two writes of a title, a name or the tags: the last
 * one wins. A card moved into a column somebody deletes in the same instant
 * goes with the column.
 *
 * ## Reading
 *
 * `read()` answers the same `BoardSpec` until the document changes, and a
 * board that shares everything that did not change: a card nobody touched is
 * the same object, so a view redraws the cards that changed and no other.
 * A change invalidates only the nodes it touched (found by the containers
 * the change names); the others are not read again.
 *
 * @module collab/binding
 */

import {
  LoroList,
  LoroText,
  UndoManager,
  type ContainerID,
  type LoroDoc,
  type LoroEventBatch,
  type LoroMap,
  type LoroTree,
  type LoroTreeNode,
  type TreeID,
} from 'loro-crdt';
import type { BoardMeta, BoardSpec, CardSpec, ColumnSpec, CommentSpec } from '../types';

/** The kind of a board's room, as its `meta` map says it. */
export const BOARD_KIND = 'board';
/** The version of the schema this binding reads and writes. */
export const BOARD_SCHEMA_VERSION = 1;
/** The root containers of a board's document. */
export const BOARD_META = 'meta';
export const BOARD_TREE = 'board';

/** The origin of the binding's own commits. */
export const BOARD_LOCAL_ORIGIN = 'board-local';
/** The origin of the commit that seeds an empty room: never undone. */
export const BOARD_SEED_ORIGIN = 'board-seed';

export type BoardBindingOptions = {
  /** The person may read the board, not change it: every change is refused. */
  readOnly?: boolean;
  /** Told after any change of the document, this binding's own included. */
  onChange?: () => void;
  /** Origins whose commits are never a step of the person's undo (the room's own). */
  undoExcludeOriginPrefixes?: string[];
  /** Changes closer than this (ms) are one step of undo. */
  undoMergeInterval?: number;
};

/** What a new card is made of. */
export type NewCard = {
  id: string;
  title: string;
  description?: string;
  tags?: string[];
  assignees?: string[];
  comments?: CommentSpec[];
};

/** What may change of a card: what is absent stays. An empty text or list removes it. */
export type CardPatch = {
  title?: string;
  description?: string;
  tags?: string[];
  assignees?: string[];
};

const rootBefore = (a: TreeID, b: TreeID): boolean => {
  const [counterA, peerA] = a.split('@');
  const [counterB, peerB] = b.split('@');
  const pa = BigInt(peerA);
  const pb = BigInt(peerB);
  return pa < pb || (pa === pb && Number(counterA) < Number(counterB));
};

const sameList = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean =>
  (a?.length ?? 0) === (b?.length ?? 0) && (a ?? []).every((each, at) => each === (b as readonly string[])[at]);

export class BoardBinding {
  readonly doc: LoroDoc;
  readOnly: boolean;
  /** How many Loro operations this binding made: what a test counts a change by. */
  ops = 0;
  readonly #tree: LoroTree;
  readonly #undo: UndoManager;
  readonly #unsubscribe: () => void;
  readonly #onChange?: () => void;
  #disposed = false;
  #root?: TreeID;
  #spec?: BoardSpec;
  /** Whether `#spec` is what the document holds now. */
  #fresh = false;
  /** The column each node was last read as, and the card. A node absent is read again. */
  readonly #columns = new Map<TreeID, ColumnSpec>();
  readonly #cards = new Map<TreeID, CardSpec>();
  /** The node whose data a container belongs to: how a change finds what it touched. */
  readonly #owner = new Map<ContainerID, TreeID>();
  /** The node of each column and of each card, by its id: as of the last read. */
  #columnNode = new Map<string, TreeID>();
  #cardNode = new Map<string, TreeID>();

  constructor(doc: LoroDoc, options: BoardBindingOptions = {}) {
    this.doc = doc;
    this.readOnly = options.readOnly ?? false;
    this.#onChange = options.onChange;
    this.#tree = doc.getTree(BOARD_TREE);
    this.#tree.enableFractionalIndex(0);
    this.#undo = new UndoManager(doc, {
      mergeInterval: options.undoMergeInterval ?? 700,
      excludeOriginPrefixes: [BOARD_SEED_ORIGIN, ...(options.undoExcludeOriginPrefixes ?? [])],
    });
    this.#unsubscribe = doc.subscribe(event => this.#changed(event));
  }

  /** Whether the document holds a board: false for a room nobody seeded yet. */
  get seeded(): boolean {
    return this.#project() !== undefined;
  }

  /** The board the document holds. The same object until the document changes. */
  read(): BoardSpec {
    const spec = this.#project();
    if (!spec) {
      throw new Error('The room holds no board yet: seed it first.');
    }
    return spec;
  }

  /** Write `spec` into an empty document, with its `meta`. Refuses a document that holds a board. */
  seed(spec: BoardSpec): void {
    this.#writable();
    if (this.seeded) {
      throw new Error('The room already holds a board.');
    }
    const meta = this.doc.getMap(BOARD_META);
    meta.set('kind', BOARD_KIND);
    meta.set('schema', BOARD_SCHEMA_VERSION);
    const root = this.#tree.createNode();
    root.data.set('title', spec.board.title);
    const description = root.data.setContainer('description', new LoroText());
    if (spec.board.description) {
      description.insert(0, spec.board.description);
    }
    const nodes = new Map<string, LoroTreeNode>();
    for (const column of spec.columns) {
      const node = root.createNode();
      node.data.set('id', column.id);
      node.data.set('name', column.name);
      nodes.set(column.id, node);
    }
    for (const card of spec.cards) {
      const column = nodes.get(card.column);
      if (!column) {
        throw new Error(`The card ${card.id} names no column: ${card.column}.`);
      }
      this.#writeCard(column.createNode(), card);
    }
    this.#commit(BOARD_SEED_ORIGIN);
  }

  // ------------------------------------------------------------------ cards

  /** A new card in the column `columnId`, at the 0-based `index` (the bottom when absent). */
  createCard(columnId: string, card: NewCard, index?: number): void {
    this.#writable();
    const column = this.#columnOf(columnId);
    if (this.#cardNode.has(card.id)) {
      throw new Error(`There is a card ${card.id} already.`);
    }
    this.#writeCard(column.createNode(index), card);
    this.#commit();
  }

  /** A card to the 0-based `index` of the column `columnId` (the bottom when absent): one operation. */
  moveCard(cardId: string, columnId: string, index?: number): void {
    this.#writable();
    const card = this.#cardOf(cardId);
    const column = this.#columnOf(columnId);
    const count = (column.children() ?? []).length;
    const same = card.parent()?.id === column.id;
    // Within its own column the card leaves its place first: the last index is one less.
    const last = same ? count - 1 : count;
    const to = index === undefined ? last : Math.max(0, Math.min(index, last));
    if (same && card.index() === to) {
      return;
    }
    card.move(column, to);
    this.ops += 1;
    this.#commit();
  }

  updateCard(cardId: string, patch: CardPatch): void {
    this.#writable();
    const data = this.#cardOf(cardId).data;
    const was = this.read().cards.find(each => each.id === cardId) as CardSpec;
    let touched = false;
    if (patch.title !== undefined && patch.title !== was.title) {
      data.set('title', patch.title);
      this.ops += 1;
      touched = true;
    }
    if (patch.description !== undefined && patch.description !== (was.description ?? '')) {
      // Only the letters that changed: what somebody else types in it meanwhile is kept.
      (data.get('description') as LoroText).update(patch.description);
      this.ops += 1;
      touched = true;
    }
    for (const key of ['tags', 'assignees'] as const) {
      const next = patch[key];
      if (next !== undefined && !sameList(next, was[key])) {
        if (next.length === 0) {
          data.delete(key);
        } else {
          data.set(key, [...next]);
        }
        this.ops += 1;
        touched = true;
      }
    }
    if (touched) {
      this.#commit();
    }
  }

  deleteCard(cardId: string): void {
    this.#writable();
    this.#tree.delete(this.#cardOf(cardId).id);
    this.ops += 1;
    this.#commit();
  }

  /** What somebody says on a card, after what was said before: one element appended. */
  addComment(cardId: string, comment: CommentSpec): void {
    this.#writable();
    const { id, author, at, text } = comment;
    (this.#cardOf(cardId).data.get('comments') as LoroList).push({ id, author, at, text });
    this.ops += 1;
    this.#commit();
  }

  deleteComment(cardId: string, commentId: string): void {
    this.#writable();
    const comments = this.#cardOf(cardId).data.get('comments') as LoroList;
    const at = (comments.toJSON() as CommentSpec[]).findIndex(each => each.id === commentId);
    if (at < 0) {
      return;
    }
    comments.delete(at, 1);
    this.ops += 1;
    this.#commit();
  }

  // ---------------------------------------------------------------- columns

  /** A new column at the 0-based `index` (on the right when absent). */
  addColumn(column: ColumnSpec, index?: number): void {
    this.#writable();
    const root = this.#rootNode();
    if (this.#columnNode.has(column.id)) {
      throw new Error(`There is a column ${column.id} already.`);
    }
    const node = root.createNode(index);
    node.data.set('id', column.id);
    node.data.set('name', column.name);
    this.ops += 3;
    this.#commit();
  }

  renameColumn(columnId: string, name: string): void {
    this.#writable();
    this.#columnOf(columnId).data.set('name', name);
    this.ops += 1;
    this.#commit();
  }

  /** A column, with its cards, to the 0-based `index` among the columns: one operation. */
  moveColumn(columnId: string, index: number): void {
    this.#writable();
    const column = this.#columnOf(columnId);
    const root = this.#rootNode();
    const last = (root.children() ?? []).length - 1;
    const to = Math.max(0, Math.min(index, last));
    if (column.index() === to) {
      return;
    }
    column.move(root, to);
    this.ops += 1;
    this.#commit();
  }

  /**
   * Remove a column. Its cards go first to the bottom of `moveCardsTo` when
   * one is given (a move each), else they go with it.
   */
  deleteColumn(columnId: string, moveCardsTo?: string): void {
    this.#writable();
    const column = this.#columnOf(columnId);
    if (moveCardsTo !== undefined) {
      const target = this.#columnOf(moveCardsTo);
      for (const card of column.children() ?? []) {
        card.move(target);
        this.ops += 1;
      }
    }
    this.#tree.delete(column.id);
    this.ops += 1;
    this.#commit();
  }

  // -------------------------------------------------------------- the board

  updateBoard(patch: Partial<BoardMeta>): void {
    this.#writable();
    const data = this.#rootNode().data;
    const was = this.read().board;
    let touched = false;
    if (patch.title !== undefined && patch.title !== was.title) {
      data.set('title', patch.title);
      this.ops += 1;
      touched = true;
    }
    if (patch.description !== undefined && patch.description !== (was.description ?? '')) {
      (data.get('description') as LoroText).update(patch.description);
      this.ops += 1;
      touched = true;
    }
    if (touched) {
      this.#commit();
    }
  }

  // ---------------------------------------------------------------- history

  canUndo(): boolean {
    return !this.readOnly && this.#undo.canUndo();
  }

  canRedo(): boolean {
    return !this.readOnly && this.#undo.canRedo();
  }

  undo(): void {
    this.#writable();
    this.#undo.undo();
  }

  redo(): void {
    this.#writable();
    this.#undo.redo();
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.#unsubscribe();
  }

  // ---------------------------------------------------------------- private

  #writable(): void {
    if (this.readOnly) {
      throw new Error('This board is read only here.');
    }
  }

  #commit(origin: string = BOARD_LOCAL_ORIGIN): void {
    this.doc.commit({ origin });
  }

  #rootNode(): LoroTreeNode {
    if (!this.#project() || !this.#root) {
      throw new Error('The room holds no board yet: seed it first.');
    }
    return this.#tree.getNodeByID(this.#root) as LoroTreeNode;
  }

  #columnOf(columnId: string): LoroTreeNode {
    this.#project();
    const node = this.#columnNode.get(columnId);
    if (!node) {
      throw new Error(`There is no column ${columnId}.`);
    }
    return this.#tree.getNodeByID(node) as LoroTreeNode;
  }

  #cardOf(cardId: string): LoroTreeNode {
    this.#project();
    const node = this.#cardNode.get(cardId);
    if (!node) {
      throw new Error(`There is no card ${cardId}.`);
    }
    return this.#tree.getNodeByID(node) as LoroTreeNode;
  }

  #writeCard(node: LoroTreeNode, card: NewCard): void {
    const data = node.data;
    data.set('id', card.id);
    data.set('title', card.title);
    const description = data.setContainer('description', new LoroText());
    if (card.description) {
      description.insert(0, card.description);
    }
    if (card.tags?.length) {
      data.set('tags', [...card.tags]);
    }
    if (card.assignees?.length) {
      data.set('assignees', [...card.assignees]);
    }
    const comments = data.setContainer('comments', new LoroList());
    for (const { id, author, at, text } of card.comments ?? []) {
      comments.push({ id, author, at, text });
    }
    this.ops += 1;
  }

  /** The document changed: what it touched is forgotten, and read again when somebody asks. */
  #changed(event: LoroEventBatch): void {
    if (this.#disposed) {
      return;
    }
    for (const each of event.events) {
      const owner = this.#owner.get(each.target);
      if (owner !== undefined) {
        this.#columns.delete(owner);
        this.#cards.delete(owner);
      }
    }
    this.#fresh = false;
    this.#onChange?.();
  }

  #own(node: TreeID, data: LoroMap): void {
    this.#owner.set(data.id, node);
    for (const key of ['description', 'comments']) {
      const held = data.get(key) as { id?: ContainerID } | undefined;
      if (held && typeof held === 'object' && typeof held.id === 'string') {
        this.#owner.set(held.id, node);
      }
    }
  }

  #readCard(node: LoroTreeNode, column: string): CardSpec {
    const was = this.#cards.get(node.id);
    if (was && was.column === column) {
      return was;
    }
    let card: CardSpec;
    if (was) {
      // Moved, and nothing of it changed: what it says is kept.
      card = { ...was, column };
    } else {
      const data = node.data.toJSON() as Record<string, unknown>;
      card = { id: data.id as string, column, title: data.title as string };
      if (data.description) {
        card.description = data.description as string;
      }
      if (Array.isArray(data.tags) && data.tags.length > 0) {
        card.tags = data.tags as string[];
      }
      if (Array.isArray(data.assignees) && data.assignees.length > 0) {
        card.assignees = data.assignees as string[];
      }
      if (Array.isArray(data.comments) && data.comments.length > 0) {
        card.comments = data.comments as CommentSpec[];
      }
      this.#own(node.id, node.data);
    }
    this.#cards.set(node.id, card);
    return card;
  }

  /** The board the document holds now: read again only where it changed. */
  #project(): BoardSpec | undefined {
    if (this.#fresh) {
      return this.#spec;
    }
    const roots = this.#tree.roots();
    if (roots.length === 0) {
      this.#spec = undefined;
      this.#root = undefined;
      this.#fresh = true;
      return undefined;
    }
    const kind = this.doc.getMap(BOARD_META).get('kind');
    if (kind !== undefined && kind !== BOARD_KIND) {
      throw new Error(`The room holds a ${String(kind)}, not a board.`);
    }
    // Seeded twice in the same instant: the board is the root everybody picks.
    const root = roots.reduce((lowest, each) => (rootBefore(each.id, lowest.id) ? each : lowest));
    if (roots.length > 1) {
      this.#dropOtherRoots(root.id);
    }
    this.#root = root.id;
    this.#owner.set(root.data.id, root.id);
    const text = root.data.get('description') as { id?: ContainerID } | undefined;
    if (text && typeof text === 'object' && typeof text.id === 'string') {
      this.#owner.set(text.id, root.id);
    }
    const title = root.data.get('title');
    if (typeof title !== 'string') {
      // The root is there and its fields are not yet: a seed that is still arriving.
      this.#spec = undefined;
      return undefined;
    }
    const description = (root.data.get('description') as LoroText | undefined)?.toString() ?? '';
    const was = this.#spec;
    const board: BoardMeta =
      was && was.board.title === title && (was.board.description ?? '') === description
        ? was.board
        : description
          ? { title, description }
          : { title };

    const columns: ColumnSpec[] = [];
    const cards: CardSpec[] = [];
    const columnNode = new Map<string, TreeID>();
    const cardNode = new Map<string, TreeID>();
    for (const node of root.children() ?? []) {
      let column = this.#columns.get(node.id);
      if (!column) {
        column = { id: node.data.get('id') as string, name: node.data.get('name') as string };
        this.#columns.set(node.id, column);
        this.#owner.set(node.data.id, node.id);
      }
      columns.push(column);
      columnNode.set(column.id, node.id);
      for (const child of node.children() ?? []) {
        const card = this.#readCard(child, column.id);
        cards.push(card);
        cardNode.set(card.id, child.id);
      }
    }
    this.#columnNode = columnNode;
    this.#cardNode = cardNode;
    const same = <T>(prev: readonly T[] | undefined, next: T[]): T[] =>
      prev && prev.length === next.length && next.every((each, at) => each === prev[at]) ? (prev as T[]) : next;
    const nextColumns = same(was?.columns, columns);
    const nextCards = same(was?.cards, cards);
    this.#spec =
      was && was.board === board && was.columns === nextColumns && was.cards === nextCards
        ? was
        : { board, columns: nextColumns, cards: nextCards };
    this.#fresh = true;
    return this.#spec;
  }

  /** The roots that are not the board leave the document, once this change is over: by whoever may write. */
  #dropOtherRoots(root: TreeID): void {
    if (this.readOnly) {
      return;
    }
    queueMicrotask(() => {
      if (this.#disposed || this.readOnly) {
        return;
      }
      const others = this.#tree.roots().filter(each => each.id !== root);
      if (others.length === 0) {
        return;
      }
      for (const each of others) {
        this.#tree.delete(each.id);
      }
      this.#commit(BOARD_SEED_ORIGIN);
    });
  }
}
