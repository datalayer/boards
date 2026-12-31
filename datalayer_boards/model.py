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

#: The kind of a board's room, as its ``meta`` map says it.
BOARD_KIND = "board"
#: The version of the schema read and written here.
BOARD_SCHEMA = 1
#: The root containers of a board's document.
BOARD_META = "meta"
BOARD_TREE = "board"

#: The origin of the commit that seeds a room.
BOARD_SEED_ORIGIN = "board-seed"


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


def board_of(doc: LoroDoc) -> dict[str, Any] | None:
    """The board a document holds, in its written form, or ``None`` for one nobody seeded."""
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
    for column in tree.children(root) or []:
        held = tree.get_meta(column).get_deep_value()
        columns.append({"id": held.get("id"), "name": held.get("name")})
        for card in tree.children(column) or []:
            cards.append(_card_of(tree.get_meta(card).get_deep_value(), held.get("id")))
    return {"board": meta, "columns": columns, "cards": cards}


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


def seed_board(doc: LoroDoc, spec: dict[str, Any]) -> None:
    """Write a checked board into an empty document, as the first person in a room does. Commits."""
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
    doc.set_next_commit_origin(BOARD_SEED_ORIGIN)
    doc.commit()


def board_doc(spec: dict[str, Any]) -> LoroDoc:
    """A new document holding ``spec``."""
    doc = LoroDoc()
    seed_board(doc, spec)
    return doc
