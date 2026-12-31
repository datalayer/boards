# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""A board as a Loro document: the schema ``@datalayer/boards`` edits in a room,
read and written from Python.

## The schema (kind ``board``, schema 1)

Two root containers:

- ``meta``, a LoroMap: ``{"kind": "board", "schema": 1}``, written by whoever
  seeds the room.
- ``board``, a LoroTree with fractional indexes, three levels deep:

  - one root node, the board. Its data map: ``title`` (a plain text) and
    ``description`` (a LoroText).
  - the root's children are the columns, left to right. A column's data map:
    ``id`` and ``name``, plain texts.
  - a column's children are its cards, top to bottom. A card's data map:
    ``id`` and ``title`` (plain texts), ``description`` (a LoroText), ``tags``
    and ``assignees`` (plain lists, written whole), ``comments`` (a LoroList
    of plain maps ``{id, author, at, text}``). ``description`` and
    ``comments`` are made with the card, so that two people who write the
    first comment in the same instant write into the same list.

What this makes of each change: a card moved, within its column or to
another, is one tree move, and so is a column moved; two people who move the
same card end with it in one place, the same for both. A comment is one
element appended; comments added by two people are both kept. Two people
typing in one description merge. A title, a name, the tags: the last write
wins.

Two people who seed one empty room in the same instant each make a root: the
board is then the root with the lowest id (lowest peer, then lowest counter),
the same for everybody, and the others are ignored.
"""

from __future__ import annotations

from typing import Any

from loro import LoroDoc, LoroList, LoroMap, LoroText, LoroTree, TreeID

from . import ops
from .spec import board_issues

#: The kind of a board's room, as its ``meta`` map says it.
BOARD_KIND = "board"
#: The version of the schema read and written here.
BOARD_SCHEMA = 1
#: The root containers of a board's document.
BOARD_META = "meta"
BOARD_TREE = "board"

#: The origin of the commit that seeds a room.
BOARD_SEED_ORIGIN = "board-seed"
#: The origin of the commits of a :class:`BoardModel` nobody gave another.
BOARD_MODEL_ORIGIN = "board-model"


def _tree(doc: LoroDoc) -> LoroTree:
    tree = doc.get_tree(BOARD_TREE)
    if not tree.is_fractional_index_enabled:
        tree.enable_fractional_index(0)
    return tree


def board_root(doc: LoroDoc) -> TreeID | None:
    """The board's node: the root with the lowest id, or ``None`` for a document nobody seeded."""
    roots = doc.get_tree(BOARD_TREE).roots
    if not roots:
        return None
    return min(roots, key=lambda node: (node.peer, node.counter))


def _card_of(data: dict[str, Any], column_id: str) -> dict[str, Any]:
    card: dict[str, Any] = {"id": data.get("id"), "column": column_id, "title": data.get("title")}
    if data.get("description"):
        card["description"] = data["description"]
    for key in ("tags", "assignees"):
        if data.get(key):
            card[key] = list(data[key])
    if data.get("comments"):
        card["comments"] = [
            {key: comment[key] for key in ("id", "author", "at", "text") if key in comment}
            for comment in data["comments"]
        ]
    return card


def _read(doc: LoroDoc) -> tuple[dict[str, Any], TreeID, dict[str, TreeID], dict[str, TreeID]] | None:
    """The board, and where each of its parts is in the tree: its root, its
    columns and its cards by id. One pass over the tree."""
    root = board_root(doc)
    if root is None:
        return None
    tree = doc.get_tree(BOARD_TREE)
    data = tree.get_meta(root).get_deep_value()
    if not isinstance(data.get("title"), str):
        return None
    meta: dict[str, Any] = {"title": data["title"]}
    if data.get("description"):
        meta["description"] = data["description"]
    columns: list[dict[str, Any]] = []
    cards: list[dict[str, Any]] = []
    column_nodes: dict[str, TreeID] = {}
    card_nodes: dict[str, TreeID] = {}
    for column in tree.children(root) or []:
        held = tree.get_meta(column).get_deep_value()
        columns.append({"id": held.get("id"), "name": held.get("name")})
        column_nodes.setdefault(held.get("id"), column)
        for card in tree.children(column) or []:
            read = _card_of(tree.get_meta(card).get_deep_value(), held.get("id"))
            cards.append(read)
            card_nodes.setdefault(read["id"], card)
    return {"board": meta, "columns": columns, "cards": cards}, root, column_nodes, card_nodes


def board_of(doc: LoroDoc) -> dict[str, Any] | None:
    """The board a document holds, in its written form, or ``None`` for one nobody seeded."""
    read = _read(doc)
    return None if read is None else read[0]


def _write_card(data: LoroMap, card: dict[str, Any]) -> None:
    data.insert("id", card["id"])
    data.insert("title", card["title"])
    description = data.insert_container("description", LoroText())
    if card.get("description"):
        description.insert(0, card["description"])
    for key in ("tags", "assignees"):
        if card.get(key):
            data.insert(key, list(card[key]))
    comments = data.insert_container("comments", LoroList())
    for comment in card.get("comments") or []:
        comments.push({key: comment[key] for key in ("id", "author", "at", "text")})


def _seed(doc: LoroDoc, spec: dict[str, Any]) -> None:
    """Write a checked board into an empty document. Commits nothing."""
    if board_root(doc) is not None:
        raise ValueError("The document already holds a board.")
    meta = doc.get_map(BOARD_META)
    meta.insert("kind", BOARD_KIND)
    meta.insert("schema", BOARD_SCHEMA)
    tree = _tree(doc)
    root = tree.create(None)
    data = tree.get_meta(root)
    data.insert("title", spec["board"]["title"])
    description = data.insert_container("description", LoroText())
    if spec["board"].get("description"):
        description.insert(0, spec["board"]["description"])
    nodes: dict[str, TreeID] = {}
    for column in spec["columns"]:
        node = tree.create(root)
        held = tree.get_meta(node)
        held.insert("id", column["id"])
        held.insert("name", column["name"])
        nodes[column["id"]] = node
    for card in spec["cards"]:
        _write_card(tree.get_meta(tree.create(nodes[card["column"]])), card)


def seed_board(doc: LoroDoc, spec: dict[str, Any]) -> None:
    """Write a checked board into an empty document, as the first person in a room does. Commits."""
    _seed(doc, spec)
    doc.set_next_commit_origin(BOARD_SEED_ORIGIN)
    doc.commit()


def board_doc(spec: dict[str, Any]) -> LoroDoc:
    """A new document holding ``spec``."""
    doc = LoroDoc()
    seed_board(doc, spec)
    return doc


# -- A board edited in place ---------------------------------------------------


class _Batch:
    def __init__(self, model: "BoardModel") -> None:
        self._model = model

    def __enter__(self) -> "BoardModel":
        self._model._batching += 1
        return self._model

    def __exit__(self, *exc: Any) -> None:
        self._model._batching -= 1
        self._model.commit()


def _held(data: LoroMap, key: str) -> Any:
    """The container a card or the board keeps under ``key``, or ``None``."""
    return getattr(data.get(key), "container", None)


class BoardModel:
    """A board in a Loro document, read and changed in place.

    Each method is one of the operations of :mod:`datalayer_boards.ops`, under
    the same name, with the same checks and the same sentences when it
    refuses (:class:`~datalayer_boards.ops.BoardRefusal`): the operation is
    worked out on the board as plain data, then written as the smallest
    change that makes the document that board. A card moved is one tree
    move, and so is a column; a comment is one element appended; a
    description is changed only where it differs, so what somebody else is
    typing in it is kept; a title, a name, the tags are one write.

    A change is committed when it is made, under ``origin``; inside
    ``with model.batch():`` nothing is committed until the block ends.
    """

    def __init__(self, doc: LoroDoc | None = None, *, origin: str = BOARD_MODEL_ORIGIN) -> None:
        self.doc = doc if doc is not None else LoroDoc()
        self.origin = origin
        self.tree = _tree(self.doc)
        self._batching = 0

    # -- transactions

    def commit(self) -> None:
        if self._batching == 0:
            self.doc.set_next_commit_origin(self.origin)
            self.doc.commit()

    def batch(self) -> _Batch:
        """Group changes into one commit: ``with model.batch(): ...``."""
        return _Batch(self)

    # -- the whole board

    @property
    def seeded(self) -> bool:
        """Whether the document holds a board: False for one nobody seeded yet."""
        return board_root(self.doc) is not None

    def seed(self, spec: dict[str, Any]) -> None:
        """Write a board into an empty document, as the first person in a room does."""
        issues = board_issues(spec)
        if issues:
            raise ValueError(f"Not a board: {issues[0]}")
        _seed(self.doc, spec)
        self.commit()

    def repair(self) -> int:
        """Delete the roots that are not the board (a second seed made in the
        same instant): the same ones whoever does it. Returns how many."""
        roots = self.tree.roots
        if len(roots) < 2:
            return 0
        board = board_root(self.doc)
        others = [root for root in roots if (root.peer, root.counter) != (board.peer, board.counter)]
        for root in others:
            self.tree.delete(root)
        self.commit()
        return len(others)

    def _state(self) -> tuple[dict[str, Any], TreeID, dict[str, TreeID], dict[str, TreeID]]:
        read = _read(self.doc)
        if read is None:
            raise ValueError("The document holds no board yet: seed it first.")
        return read

    def to_dict(self) -> dict[str, Any]:
        """The board, in its written form."""
        return self._state()[0]

    # -- writing

    def _text(self, data: LoroMap, key: str, value: str) -> None:
        text = _held(data, key)
        if isinstance(text, LoroText):
            text.update(value)
        else:
            # A card or a board written by something that made no text for it.
            text = data.insert_container(key, LoroText())
            if value:
                text.insert(0, value)

    def _labels(self, data: LoroMap, key: str, value: list[str] | None) -> None:
        if value:
            data.insert(key, list(value))
        else:
            data.delete(key)

    def _place(self, after: dict[str, Any], nodes: dict[str, TreeID], columns: dict[str, TreeID], card_id: str) -> None:
        """Move a card where ``after`` has it: one tree move."""
        card = next(each for each in after["cards"] if each["id"] == card_id)
        index = [each["id"] for each in ops.cards_of(after, card["column"])].index(card_id)
        self.tree.mov_to(nodes[card_id], index, columns[card["column"]])

    # -- the board

    def update_board(self, *, title: Any = None, description: Any = None) -> None:
        spec, root, _, _ = self._state()
        after = ops.update_board(spec, title=title, description=description)
        data = self.tree.get_meta(root)
        if after["board"]["title"] != spec["board"]["title"]:
            data.insert("title", after["board"]["title"])
        if after["board"].get("description", "") != spec["board"].get("description", ""):
            self._text(data, "description", after["board"].get("description", ""))
        self.commit()

    # -- cards

    def create_card(
        self,
        *,
        column: Any,
        title: Any,
        description: Any = None,
        tags: Any = None,
        assignees: Any = None,
        position: Any = None,
    ) -> str:
        """A new card in a column. Answers its id."""
        spec, _, columns, _ = self._state()
        after, card_id = ops.create_card(
            spec, column=column, title=title, description=description, tags=tags, assignees=assignees, position=position
        )
        card = next(each for each in after["cards"] if each["id"] == card_id)
        index = [each["id"] for each in ops.cards_of(after, card["column"])].index(card_id)
        _write_card(self.tree.get_meta(self.tree.create_at(index, columns[card["column"]])), card)
        self.commit()
        return card_id

    def update_card(self, card: Any, *, title: Any = None, description: Any = None, tags: Any = None, assignees: Any = None) -> str:
        """Change what a card says; what is not given stays. Answers its id."""
        spec, _, _, nodes = self._state()
        after, card_id = ops.update_card(spec, card, title=title, description=description, tags=tags, assignees=assignees)
        self._rewrite(spec, after, nodes, card_id)
        return card_id

    def set_tags(self, card: Any, tags: Any) -> str:
        spec, _, _, nodes = self._state()
        after, card_id = ops.set_tags(spec, card, tags)
        self._rewrite(spec, after, nodes, card_id)
        return card_id

    def _rewrite(self, spec: dict[str, Any], after: dict[str, Any], nodes: dict[str, TreeID], card_id: str) -> None:
        was = next(each for each in spec["cards"] if each["id"] == card_id)
        now = next(each for each in after["cards"] if each["id"] == card_id)
        data = self.tree.get_meta(nodes[card_id])
        if now["title"] != was["title"]:
            data.insert("title", now["title"])
        if now.get("description", "") != was.get("description", ""):
            self._text(data, "description", now.get("description", ""))
        for key in ("tags", "assignees"):
            if now.get(key) != was.get(key):
                self._labels(data, key, now.get(key))
        self.commit()

    def delete_card(self, card: Any) -> str:
        spec, _, _, nodes = self._state()
        _, card_id = ops.delete_card(spec, card)
        self.tree.delete(nodes[card_id])
        self.commit()
        return card_id

    def _moved(self, operation: Any, *arguments: Any) -> str:
        spec, _, columns, nodes = self._state()
        after, card_id = operation(spec, *arguments)
        self._place(after, nodes, columns, card_id)
        self.commit()
        return card_id

    def move_card(self, card: Any, column: Any, position: Any = None) -> str:
        """A card into a column, by the column's name: one tree move."""
        return self._moved(ops.move_card, card, column, position)

    def move_card_right(self, card: Any) -> str:
        return self._moved(ops.move_card_right, card)

    def move_card_left(self, card: Any) -> str:
        return self._moved(ops.move_card_left, card)

    def reorder_card(self, card: Any, position: Any) -> str:
        return self._moved(ops.reorder_card, card, position)

    def add_comment(self, card: Any, text: Any, author: Any) -> str:
        """What somebody says on a card: one element appended. Answers the comment's id."""
        spec, _, _, nodes = self._state()
        after, comment_id = ops.add_comment(spec, card, text, author)
        found = ops.find_card(spec, card)
        comment = next(each for each in after["cards"] if each["id"] == found["id"])["comments"][-1]
        data = self.tree.get_meta(nodes[found["id"]])
        comments = _held(data, "comments")
        if not isinstance(comments, LoroList):
            comments = data.insert_container("comments", LoroList())
        comments.push({key: comment[key] for key in ("id", "author", "at", "text")})
        self.commit()
        return comment_id

    # -- columns

    def add_column(self, name: Any, position: Any = None) -> str:
        """A new column. Answers its id."""
        spec, root, _, _ = self._state()
        after, column_id = ops.add_column(spec, name, position)
        index = [each["id"] for each in after["columns"]].index(column_id)
        held = self.tree.get_meta(self.tree.create_at(index, root))
        held.insert("id", column_id)
        held.insert("name", after["columns"][index]["name"])
        self.commit()
        return column_id

    def rename_column(self, column: Any, name: Any) -> str:
        spec, _, columns, _ = self._state()
        after, column_id = ops.rename_column(spec, column, name)
        renamed = next(each for each in after["columns"] if each["id"] == column_id)
        self.tree.get_meta(columns[column_id]).insert("name", renamed["name"])
        self.commit()
        return column_id

    def move_column(self, column: Any, position: Any) -> str:
        """A column to another place: one tree move."""
        spec, root, columns, _ = self._state()
        after, column_id = ops.move_column(spec, column, position)
        self.tree.mov_to(columns[column_id], [each["id"] for each in after["columns"]].index(column_id), root)
        self.commit()
        return column_id

    def delete_column(self, column: Any, *, move_cards_to: Any = None, delete_cards: bool = False) -> str:
        """Remove a column: its cards move to another, one tree move each, or go with it."""
        spec, _, columns, nodes = self._state()
        after, column_id = ops.delete_column(spec, column, move_cards_to=move_cards_to, delete_cards=delete_cards)
        kept = {each["id"] for each in after["cards"]}
        for card in ops.cards_of(spec, column_id):
            if card["id"] in kept:
                self._place(after, nodes, columns, card["id"])
        self.tree.delete(columns[column_id])
        self.commit()
        return column_id
