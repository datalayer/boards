# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""The boards plugin's commands, on the Python side.

The twin of what ``src/plugin/index.tsx`` registers in the browser, under the
same ids, with the same arguments, the same answers and the same sentences of
refusal: ``agent_tools.json`` names each as a tool (``boards_move_card`` is
``boards.moveCard``), and the one bundle describes both halves.

Here a command reads a board from its file, changes it
(:mod:`datalayer_boards.ops`) and writes it back, one write per command. In
the browser the same command is one operation in the board's room. A store
has no open board, so ``id`` is asked for here; and it has no screen, so
``boards.open`` is the browser's alone.

@module datalayer_boards.commands
"""

from __future__ import annotations

import json
from typing import Any, Callable, Mapping

from reactor import Command, PluginCommands

from . import ops
from .ops import BoardRefusal
from .spec import InvalidBoard, starter_board
from .storage import BoardNotFound, BoardRecord, BoardStore, InvalidBoardId

#: The ids of the data commands, as the TypeScript half spells them.
BOARDS_DATA_COMMANDS: dict[str, str] = {
    "listBoards": "boards.listBoards",
    "getBoard": "boards.getBoard",
    "createBoard": "boards.createBoard",
    "updateBoard": "boards.updateBoard",
    "deleteBoard": "boards.deleteBoard",
    "getCard": "boards.getCard",
    "createCard": "boards.createCard",
    "updateCard": "boards.updateCard",
    "deleteCard": "boards.deleteCard",
    "moveCard": "boards.moveCard",
    "moveCardRight": "boards.moveCardRight",
    "moveCardLeft": "boards.moveCardLeft",
    "reorderCard": "boards.reorderCard",
    "setTags": "boards.setTags",
    "addComment": "boards.addComment",
    "addColumn": "boards.addColumn",
    "renameColumn": "boards.renameColumn",
    "moveColumn": "boards.moveColumn",
    "deleteColumn": "boards.deleteColumn",
}

#: The commands that need a screen: registered by the TypeScript plugin in a host that has one.
BOARDS_SCREEN_COMMANDS: tuple[str, ...] = ("boards.list", "boards.open")

#: Who writes a comment when the command names nobody.
DEFAULT_AUTHOR = "Agent"


def _argument(value: Any) -> Mapping[str, Any]:
    """A command's argument as a mapping: an object, or the JSON text of one."""
    if value is None:
        return {}
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except json.JSONDecodeError as error:
            raise ValueError(f"The argument is not valid JSON: {error}") from None
    if not isinstance(value, Mapping):
        raise ValueError("The argument must be an object.")
    return value


def _id_of(argument: Mapping[str, Any]) -> str:
    identifier = argument.get("id")
    if not isinstance(identifier, str) or not identifier:
        raise ValueError("Which board? There is no open board on a server: pass its `id`, as listed by boards_list_boards.")
    return identifier


def _existing(store: BoardStore, identifier: str) -> BoardRecord:
    try:
        return store.get(identifier)
    except BoardNotFound:
        raise ValueError(f"There is no board {identifier}.") from None
    except InvalidBoardId:
        raise ValueError(f"{identifier} is not a board id: `collection/slug` or `slug`.") from None
    except InvalidBoard as error:
        raise ValueError(f"The file of {identifier} is not a board: {error}") from None


def board_summary(record: BoardRecord) -> dict[str, Any]:
    """A board in a list: enough to choose it and to address it."""
    meta = record.spec["board"]
    return {
        "id": record.id,
        "collection": record.collection,
        "slug": record.slug,
        "title": meta["title"],
        "description": meta.get("description"),
        "columns": len(record.spec["columns"]),
        "cards": len(record.spec["cards"]),
        "source": "server",
    }


def board_details(record: BoardRecord) -> dict[str, Any]:
    """A board, compact, for reading before changing it."""
    return {"id": record.id, **ops.board_outline(record.spec)}


def register_board_commands(commands: PluginCommands, store: BoardStore) -> None:
    """Register the board data commands against *store*."""

    def changed(argument: Any, change: Callable[[dict[str, Any], Mapping[str, Any]], tuple[dict[str, Any], dict[str, Any]]]) -> dict[str, Any]:
        """Read the board, change it, write it: one lock around the three, so no other write lands between."""
        arguments = _argument(argument)
        identifier = _id_of(arguments)
        with store.locked():
            record = _existing(store, identifier)
            spec, answer = change(record.spec, arguments)
            store.put(record.collection, record.slug, spec)
        return {"ok": True, "board": identifier, **answer}

    def placed(result: tuple[dict[str, Any], str]) -> tuple[dict[str, Any], dict[str, Any]]:
        spec, card_id = result
        return spec, {"card": ops.card_place(spec, card_id)}

    def columned(result: tuple[dict[str, Any], str]) -> tuple[dict[str, Any], dict[str, Any]]:
        spec, column_id = result
        return spec, {"column": column_id, "columns": [column["name"] for column in spec["columns"]]}

    def list_boards() -> list[dict[str, Any]]:
        return [board_summary(record) for record in store.list()]

    def get_board(argument: Any = None) -> dict[str, Any]:
        return board_details(_existing(store, _id_of(_argument(argument))))

    def create_board(argument: Any = None) -> dict[str, Any]:
        arguments = _argument(argument)
        slug = arguments.get("slug") if isinstance(arguments.get("slug"), str) else ""
        if not slug:
            raise ValueError("A new board needs a `slug`: the short name in its address.")
        title = arguments.get("title")
        if not isinstance(title, str) or not title.strip():
            raise ValueError("A new board needs a `title`.")
        description = arguments.get("description") if isinstance(arguments.get("description"), str) else ""
        spec = starter_board(title.strip(), description)
        names = arguments.get("columns")
        if names is not None:
            if not isinstance(names, list):
                raise ValueError("`columns` is a list of names.")
            spec = {**spec, "columns": []}
            for name in names:
                spec, _ = ops.add_column(spec, name)
        collection = arguments.get("collection") if isinstance(arguments.get("collection"), str) else ""
        try:
            with store.locked():
                try:
                    store.get(f"{collection}/{slug}" if collection else slug)
                except (BoardNotFound, InvalidBoard):
                    pass
                else:
                    raise ValueError(f"There is a board {collection + '/' if collection else ''}{slug} already.")
                record = store.put(collection, slug, spec)
        except InvalidBoardId:
            raise ValueError(f"{slug} is not an address: lowercase letters, digits, `-`, `_` and `.`.") from None
        return {"ok": True, **board_details(record)}

    def update_board(argument: Any = None) -> dict[str, Any]:
        return changed(
            argument,
            lambda spec, a: (
                (new := ops.update_board(spec, title=a.get("title"), description=a.get("description"))),
                {"title": new["board"]["title"]},
            ),
        )

    def delete_board(argument: Any = None) -> dict[str, Any]:
        identifier = _id_of(_argument(argument))
        try:
            store.delete(identifier)
        except BoardNotFound:
            raise ValueError(f"There is no board {identifier}.") from None
        return {"ok": True, "id": identifier}

    def get_card(argument: Any = None) -> dict[str, Any]:
        arguments = _argument(argument)
        return ops.card_details(_existing(store, _id_of(arguments)).spec, arguments.get("card"))

    def create_card(argument: Any = None) -> dict[str, Any]:
        return changed(
            argument,
            lambda spec, a: placed(
                ops.create_card(
                    spec,
                    column=a.get("column"),
                    title=a.get("title"),
                    description=a.get("description"),
                    tags=a.get("tags"),
                    assignees=a.get("assignees"),
                    position=a.get("position"),
                )
            ),
        )

    def update_card(argument: Any = None) -> dict[str, Any]:
        return changed(
            argument,
            lambda spec, a: placed(
                ops.update_card(
                    spec,
                    a.get("card"),
                    title=a.get("title"),
                    description=a.get("description"),
                    tags=a.get("tags"),
                    assignees=a.get("assignees"),
                )
            ),
        )

    def delete_card(argument: Any = None) -> dict[str, Any]:
        def change(spec: dict[str, Any], a: Mapping[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
            new, card_id = ops.delete_card(spec, a.get("card"))
            return new, {"deleted": card_id}

        return changed(argument, change)

    def move_card(argument: Any = None) -> dict[str, Any]:
        return changed(argument, lambda spec, a: placed(ops.move_card(spec, a.get("card"), a.get("column"), a.get("position"))))

    def move_card_right(argument: Any = None) -> dict[str, Any]:
        return changed(argument, lambda spec, a: placed(ops.move_card_right(spec, a.get("card"))))

    def move_card_left(argument: Any = None) -> dict[str, Any]:
        return changed(argument, lambda spec, a: placed(ops.move_card_left(spec, a.get("card"))))

    def reorder_card(argument: Any = None) -> dict[str, Any]:
        return changed(argument, lambda spec, a: placed(ops.reorder_card(spec, a.get("card"), a.get("position"))))

    def set_tags(argument: Any = None) -> dict[str, Any]:
        def change(spec: dict[str, Any], a: Mapping[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
            if a.get("tags") is None:
                raise BoardRefusal("Pass `tags`: the card's tags, all of them (an empty list removes them).")
            new, card_id = ops.set_tags(spec, a.get("card"), a.get("tags"))
            card = next(each for each in new["cards"] if each["id"] == card_id)
            return new, {"card": card_id, "tags": card.get("tags", [])}

        return changed(argument, change)

    def add_comment(argument: Any = None) -> dict[str, Any]:
        def change(spec: dict[str, Any], a: Mapping[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
            author = a.get("author") if a.get("author") is not None else DEFAULT_AUTHOR
            new, comment_id = ops.add_comment(spec, a.get("card"), a.get("text"), author)
            card = ops.find_card(new, a.get("card"))
            return new, {"card": card["id"], "comment": comment_id, "comments": len(card["comments"])}

        return changed(argument, change)

    def add_column(argument: Any = None) -> dict[str, Any]:
        return changed(argument, lambda spec, a: columned(ops.add_column(spec, a.get("name"), a.get("position"))))

    def rename_column(argument: Any = None) -> dict[str, Any]:
        return changed(argument, lambda spec, a: columned(ops.rename_column(spec, a.get("column"), a.get("name"))))

    def move_column(argument: Any = None) -> dict[str, Any]:
        return changed(argument, lambda spec, a: columned(ops.move_column(spec, a.get("column"), a.get("position"))))

    def delete_column(argument: Any = None) -> dict[str, Any]:
        return changed(
            argument,
            lambda spec, a: columned(
                ops.delete_column(
                    spec, a.get("column"), move_cards_to=a.get("move_cards_to"), delete_cards=a.get("delete_cards") is True
                )
            ),
        )

    registrations: list[tuple[str, str, str, Any]] = [
        ("listBoards", "List the boards", "Every board in the store: id, title, columns, cards", list_boards),
        ("getBoard", "Read a board", "A board's columns and cards, compact", get_board),
        ("createBoard", "Create a board", "A board under a slug, with a title", create_board),
        ("updateBoard", "Change a board", "A board's title or description", update_board),
        ("deleteBoard", "Delete a board", "Remove a board by id. Irreversible.", delete_board),
        ("getCard", "Read a card", "One card, with its description and comments", get_card),
        ("createCard", "Add a card", "A card in a column, by the column's name", create_card),
        ("updateCard", "Change a card", "A card's title, description, tags or assignees", update_card),
        ("deleteCard", "Remove a card", "A card, with its comments", delete_card),
        ("moveCard", "Move a card", "A card to a column, by the column's name", move_card),
        ("moveCardRight", "Move a card right", "A card to the column on the right", move_card_right),
        ("moveCardLeft", "Move a card left", "A card to the column on the left", move_card_left),
        ("reorderCard", "Reorder a card", "A card up or down in its column", reorder_card),
        ("setTags", "Set a card's tags", "The whole list of a card's tags", set_tags),
        ("addComment", "Comment on a card", "A comment, with its author and time", add_comment),
        ("addColumn", "Add a column", "A column, on the right unless told otherwise", add_column),
        ("renameColumn", "Rename a column", "Another name for a column", rename_column),
        ("moveColumn", "Move a column", "A column, with its cards", move_column),
        ("deleteColumn", "Remove a column", "A column; its cards moved or removed", delete_column),
    ]
    for order, (key, name, description, execute) in enumerate(registrations):
        commands.register(
            Command(
                id=BOARDS_DATA_COMMANDS[key],
                name=name,
                description=description,
                execute=execute,
                category="Boards",
                octicon="project",
                order=order,
            )
        )


__all__ = [
    "BOARDS_DATA_COMMANDS",
    "BOARDS_SCREEN_COMMANDS",
    "DEFAULT_AUTHOR",
    "board_details",
    "board_summary",
    "register_board_commands",
]
