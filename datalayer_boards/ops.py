# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""What is done to a board, on its plain data: each operation takes a board and
answers the board changed, or refuses with a sentence (:class:`BoardRefusal`).

The same operations, under the same names and with the same sentences, as the
ones ``@datalayer/boards`` runs on a board open in a room
(``src/collab/binding.ts``); these work on a board read from its file, for
the commands of a server that has no screen.

A column is named by its name (any case) or its id; a card by its id, or by
its title when one card only has it. A position is ``top``, ``bottom`` or a
number counted from 1.
"""

from __future__ import annotations

from typing import Any

from .spec import (
    CARD_TITLE_MAX,
    COLUMN_NAME_MAX,
    LABEL_MAX,
    TITLE_MAX,
    column_id_for,
    new_card_id,
    new_comment_id,
    now,
)

Spec = dict[str, Any]


class BoardRefusal(ValueError):
    """An operation that cannot be done, in a sentence somebody can act on."""


# -- Finding ------------------------------------------------------------------


def column_names(spec: Spec) -> str:
    names = ", ".join(column["name"] for column in spec["columns"])
    return f"The columns are: {names}." if names else "The board has no column yet."


def find_column(spec: Spec, name: Any) -> dict[str, Any]:
    """The column called ``name`` (its name in any case, or its id), or a refusal that lists the names."""
    wanted = name.strip() if isinstance(name, str) else ""
    if not wanted:
        raise BoardRefusal(f"Which column? {column_names(spec)}")
    for column in spec["columns"]:
        if column["id"] == wanted:
            return column
    folded = wanted.casefold()
    for column in spec["columns"]:
        if column["name"].casefold() == folded:
            return column
    raise BoardRefusal(f'There is no column "{wanted}". {column_names(spec)}')


def find_card(spec: Spec, card: Any) -> dict[str, Any]:
    """The card with this id, or the one card with this title; a refusal otherwise."""
    wanted = card.strip() if isinstance(card, str) else ""
    if not wanted:
        raise BoardRefusal("Which card? Pass its id, or its title.")
    for each in spec["cards"]:
        if each["id"] == wanted:
            return each
    folded = wanted.casefold()
    titled = [each for each in spec["cards"] if each["title"].casefold() == folded]
    if len(titled) == 1:
        return titled[0]
    if titled:
        ids = ", ".join(each["id"] for each in titled)
        raise BoardRefusal(f'"{wanted}" is the title of {len(titled)} cards: use an id ({ids}).')
    raise BoardRefusal(f'There is no card "{wanted}".')


def cards_of(spec: Spec, column_id: str) -> list[dict[str, Any]]:
    return [card for card in spec["cards"] if card["column"] == column_id]


def _index_for(position: Any, count: int, what: str) -> int:
    """The 0-based index a position names among ``count`` others (``count`` is a valid answer: the end)."""
    if position is None or position == "bottom" or position == "last":
        return count
    if position == "top" or position == "first":
        return 0
    if isinstance(position, bool) or not isinstance(position, int) or position < 1:
        raise BoardRefusal(f"A position is `top`, `bottom` or a number from 1: {position!r} is none of them.")
    if position > count + 1:
        raise BoardRefusal(f"There is no position {position}: {what} {count + 1} at most.")
    return position - 1


def _text(value: Any, what: str, most: int | None = None) -> str:
    if not isinstance(value, str) or not value.strip():
        raise BoardRefusal(f"{what} is a text, not empty.")
    text = value.strip()
    if most is not None and len(text) > most:
        raise BoardRefusal(f"{what} is {most} characters at most.")
    return text


def _labels(value: Any, what: str) -> list[str]:
    if not isinstance(value, list) or not all(isinstance(each, str) for each in value):
        raise BoardRefusal(f"`{what}` is a list of texts.")
    out: list[str] = []
    for each in value:
        label = each.strip()
        if not label or len(label) > LABEL_MAX:
            raise BoardRefusal(f"Each of `{what}` is a text of 1 to {LABEL_MAX} characters.")
        if label not in out:
            out.append(label)
    return out


def _placed(spec: Spec, card: dict[str, Any], column_id: str, index: int) -> Spec:
    """The board with ``card`` at ``index`` of the cards of ``column_id``; every other card where it was."""
    others = [each for each in spec["cards"] if each["id"] != card["id"]]
    there = [each for each in others if each["column"] == column_id]
    moved = {**card, "column": column_id}
    if index >= len(there):
        # After the last card of the column, or at the end of the list for an empty column.
        at = others.index(there[-1]) + 1 if there else len(others)
    else:
        at = others.index(there[index])
    return {**spec, "cards": [*others[:at], moved, *others[at:]]}


def _replaced(spec: Spec, card: dict[str, Any]) -> Spec:
    return {**spec, "cards": [card if each["id"] == card["id"] else each for each in spec["cards"]]}


# -- Answers ------------------------------------------------------------------


def card_place(spec: Spec, card_id: str) -> dict[str, Any]:
    """Where a card is: its column's name, and its position from the top, from 1."""
    card = next(each for each in spec["cards"] if each["id"] == card_id)
    column = next(each for each in spec["columns"] if each["id"] == card["column"])
    position = [each["id"] for each in cards_of(spec, column["id"])].index(card_id) + 1
    return {"id": card_id, "title": card["title"], "column": column["name"], "position": position}


def board_outline(spec: Spec) -> dict[str, Any]:
    """A board, compact: what an agent reads before it changes anything. Descriptions
    and comments are left out (their count is said); :func:`card_details` has them."""
    columns = []
    for column in spec["columns"]:
        rows = []
        for card in cards_of(spec, column["id"]):
            row: dict[str, Any] = {"id": card["id"], "title": card["title"]}
            if card.get("tags"):
                row["tags"] = card["tags"]
            if card.get("assignees"):
                row["assignees"] = card["assignees"]
            if card.get("comments"):
                row["comments"] = len(card["comments"])
            rows.append(row)
        columns.append({"id": column["id"], "name": column["name"], "cards": rows})
    out: dict[str, Any] = {"title": spec["board"]["title"]}
    if spec["board"].get("description"):
        out["description"] = spec["board"]["description"]
    out["columns"] = columns
    return out


def card_details(spec: Spec, card: Any) -> dict[str, Any]:
    found = find_card(spec, card)
    return {**found, **{key: value for key, value in card_place(spec, found["id"]).items() if key != "id"}}


# -- Cards --------------------------------------------------------------------


def create_card(
    spec: Spec,
    *,
    column: Any,
    title: Any,
    description: Any = None,
    tags: Any = None,
    assignees: Any = None,
    position: Any = None,
    card_id: str | None = None,
) -> tuple[Spec, str]:
    """A new card in a column, at the bottom unless a position says otherwise. Answers the board and the card's id."""
    target = find_column(spec, column)
    card: dict[str, Any] = {
        "id": card_id or new_card_id(),
        "column": target["id"],
        "title": _text(title, "A card's `title`", CARD_TITLE_MAX),
    }
    if description is not None:
        if not isinstance(description, str):
            raise BoardRefusal("A card's `description` is a text.")
        if description:
            card["description"] = description
    if tags is not None and (labels := _labels(tags, "tags")):
        card["tags"] = labels
    if assignees is not None and (people := _labels(assignees, "assignees")):
        card["assignees"] = people
    index = _index_for(position, len(cards_of(spec, target["id"])), f'"{target["name"]}" has room for')
    return _placed(spec, card, target["id"], index), card["id"]


def update_card(
    spec: Spec,
    card: Any,
    *,
    title: Any = None,
    description: Any = None,
    tags: Any = None,
    assignees: Any = None,
) -> tuple[Spec, str]:
    """Change what a card says; what is not given stays. An empty description, or an empty list, removes it."""
    found = find_card(spec, card)
    if title is None and description is None and tags is None and assignees is None:
        raise BoardRefusal("Nothing to change: pass `title`, `description`, `tags` or `assignees`.")
    changed = dict(found)
    if title is not None:
        changed["title"] = _text(title, "A card's `title`", CARD_TITLE_MAX)
    if description is not None:
        if not isinstance(description, str):
            raise BoardRefusal("A card's `description` is a text.")
        changed.pop("description", None)
        if description:
            changed["description"] = description
    for key, value in (("tags", tags), ("assignees", assignees)):
        if value is not None:
            changed.pop(key, None)
            if labels := _labels(value, key):
                changed[key] = labels
    return _replaced(spec, changed), found["id"]


def set_tags(spec: Spec, card: Any, tags: Any) -> tuple[Spec, str]:
    if tags is None:
        raise BoardRefusal("Pass `tags`: the card's tags, all of them (an empty list removes them).")
    return update_card(spec, card, tags=tags)


def delete_card(spec: Spec, card: Any) -> tuple[Spec, str]:
    found = find_card(spec, card)
    return {**spec, "cards": [each for each in spec["cards"] if each["id"] != found["id"]]}, found["id"]


def move_card(spec: Spec, card: Any, column: Any, position: Any = None) -> tuple[Spec, str]:
    """A card into a column, by the column's name: at the bottom unless a position says otherwise."""
    found = find_card(spec, card)
    target = find_column(spec, column)
    there = [each for each in cards_of(spec, target["id"]) if each["id"] != found["id"]]
    index = _index_for(position, len(there), f'"{target["name"]}" has room for')
    return _placed(spec, found, target["id"], index), found["id"]


def _neighbour(spec: Spec, card: Any, step: int) -> tuple[Spec, str]:
    found = find_card(spec, card)
    ids = [column["id"] for column in spec["columns"]]
    at = ids.index(found["column"]) + step
    if at < 0 or at >= len(ids):
        here = spec["columns"][ids.index(found["column"])]["name"]
        side = "right" if step > 0 else "left"
        raise BoardRefusal(f'"{found["title"]}" is in "{here}", and there is no column on its {side}. {column_names(spec)}')
    return _placed(spec, found, ids[at], len(cards_of(spec, ids[at]))), found["id"]


def move_card_right(spec: Spec, card: Any) -> tuple[Spec, str]:
    """A card to the bottom of the column on the right of its own."""
    return _neighbour(spec, card, 1)


def move_card_left(spec: Spec, card: Any) -> tuple[Spec, str]:
    """A card to the bottom of the column on the left of its own."""
    return _neighbour(spec, card, -1)


def reorder_card(spec: Spec, card: Any, position: Any) -> tuple[Spec, str]:
    """A card to another position of its own column."""
    found = find_card(spec, card)
    if position is None:
        raise BoardRefusal("Where to? Pass `position`: `top`, `bottom` or a number from 1.")
    there = [each for each in cards_of(spec, found["column"]) if each["id"] != found["id"]]
    index = _index_for(position, len(there), "its column has room for")
    return _placed(spec, found, found["column"], index), found["id"]


def add_comment(spec: Spec, card: Any, text: Any, author: Any, *, at: str | None = None, comment_id: str | None = None) -> tuple[Spec, str]:
    """What somebody says on a card, after what was said before. Answers the board and the comment's id."""
    found = find_card(spec, card)
    comment = {
        "id": comment_id or new_comment_id(),
        "author": _text(author, "A comment's `author`", 100),
        "at": at or now(),
        "text": _text(text, "A comment's `text`"),
    }
    changed = {**found, "comments": [*found.get("comments", []), comment]}
    return _replaced(spec, changed), comment["id"]


# -- Columns ------------------------------------------------------------------


def add_column(spec: Spec, name: Any, position: Any = None) -> tuple[Spec, str]:
    """A new column, on the right unless a position says otherwise. Answers the board and the column's id."""
    text = _text(name, "A column's `name`", COLUMN_NAME_MAX)
    folded = text.casefold()
    if any(column["name"].casefold() == folded for column in spec["columns"]):
        raise BoardRefusal(f'There is already a column "{text}". {column_names(spec)}')
    index = _index_for(position, len(spec["columns"]), "the board has room for")
    column = {"id": column_id_for(text, {each["id"] for each in spec["columns"]}), "name": text}
    return {**spec, "columns": [*spec["columns"][:index], column, *spec["columns"][index:]]}, column["id"]


def rename_column(spec: Spec, column: Any, name: Any) -> tuple[Spec, str]:
    """Another name for a column. Its id stays, and so do its cards."""
    found = find_column(spec, column)
    text = _text(name, "A column's `name`", COLUMN_NAME_MAX)
    folded = text.casefold()
    if any(each["name"].casefold() == folded and each["id"] != found["id"] for each in spec["columns"]):
        raise BoardRefusal(f'There is already a column "{text}". {column_names(spec)}')
    columns = [{**each, "name": text} if each["id"] == found["id"] else each for each in spec["columns"]]
    return {**spec, "columns": columns}, found["id"]


def move_column(spec: Spec, column: Any, position: Any) -> tuple[Spec, str]:
    """A column to another place: ``left`` or ``right`` by one, ``first``, ``last``, or a number from 1."""
    found = find_column(spec, column)
    others = [each for each in spec["columns"] if each["id"] != found["id"]]
    at = [each["id"] for each in spec["columns"]].index(found["id"])
    if position == "left" or position == "right":
        index = at + (1 if position == "right" else -1)
        if index < 0 or index > len(others):
            raise BoardRefusal(f'"{found["name"]}" is already the {"last" if position == "right" else "first"} column.')
    elif position is None:
        raise BoardRefusal("Where to? Pass `position`: `left`, `right`, `first`, `last` or a number from 1.")
    else:
        index = _index_for(position, len(others), "the board has room for")
    return {**spec, "columns": [*others[:index], found, *others[index:]]}, found["id"]


def delete_column(spec: Spec, column: Any, *, move_cards_to: Any = None, delete_cards: bool = False) -> tuple[Spec, str]:
    """Remove a column. Its cards go to another column (``move_cards_to``), or go with it (``delete_cards``)."""
    found = find_column(spec, column)
    held = cards_of(spec, found["id"])
    cards = spec["cards"]
    if held:
        if move_cards_to is not None:
            target = find_column(spec, move_cards_to)
            if target["id"] == found["id"]:
                raise BoardRefusal(f'The cards of "{found["name"]}" cannot stay in the column that is removed.')
            kept = [each for each in cards if each["column"] != found["id"]]
            there = [each for each in kept if each["column"] == target["id"]]
            at = kept.index(there[-1]) + 1 if there else len(kept)
            cards = [*kept[:at], *({**each, "column": target["id"]} for each in held), *kept[at:]]
        elif delete_cards is True:
            cards = [each for each in cards if each["column"] != found["id"]]
        else:
            count = f"{len(held)} card{'s' if len(held) != 1 else ''}"
            raise BoardRefusal(
                f'"{found["name"]}" holds {count}. Say where they go with `move_cards_to`, or pass `delete_cards: true`.'
            )
    columns = [each for each in spec["columns"] if each["id"] != found["id"]]
    return {**spec, "columns": columns, "cards": cards}, found["id"]


# -- The board ----------------------------------------------------------------


def update_board(spec: Spec, *, title: Any = None, description: Any = None) -> Spec:
    """The board's title and description; what is not given stays."""
    if title is None and description is None:
        raise BoardRefusal("Nothing to change: pass `title` or `description`.")
    meta = dict(spec["board"])
    if title is not None:
        meta["title"] = _text(title, "A board's `title`", TITLE_MAX)
    if description is not None:
        if not isinstance(description, str):
            raise BoardRefusal("A board's `description` is a text.")
        meta.pop("description", None)
        if description:
            meta["description"] = description
    return {**spec, "board": meta}
