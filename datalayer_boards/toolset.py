# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""The `boards` toolset: read and edit a board's columns, cards and comments.

The tools work in the board's room, with the people who have it open: each
edit is one small operation there (a card moved is one tree move), seen at
once by everybody. Any ``reactor_mcp_server`` host serves them: the Datalayer
MCP server for a board of a Space, ``boards server`` for a ``.board`` file.
"""

from __future__ import annotations

from typing import Annotated, Any, Dict, List, Optional, Sequence, Union

from loro_sync.mcp import KindExtension, RoomSession, discover_rooms, page
from mcp.types import CallToolResult
from pydantic import Field
from reactor_mcp_server import ToolSpec

from . import ops
from .__version__ import __version__
from .model import BOARD_KIND, BoardModel

RoomId = Annotated[str, Field(description="The board's id: the room to work in.")]
CardRef = Annotated[str, Field(description="The card: its id, from board_read. Its title works when one card only has it.")]
ColumnRef = Annotated[str, Field(description="The column, by its name as board_read gives it (any case).")]
Position = Annotated[
    Optional[Union[int, str]],
    Field(description="Where in the column: `top`, `bottom`, or a number counted from 1."),
]
# What a page holds of a board shown in a conversation (`board_show`): the
# cards of a column, and the characters of a card's description on the board.
SHOWN_CARDS = 50
SHOWN_CARDS_MAX = 200
SHOWN_EXCERPT = 240

Labels = Annotated[List[str], Field(description="Short texts, all of them: the list replaces the one there. An empty list removes them.")]


def _model(session: RoomSession) -> BoardModel:
    return session.model


def _author(session: RoomSession) -> str:
    user = session.client.user or {}
    return user.get("name") or user.get("id") or "Agent"


def _row(card: Dict[str, Any], column: str) -> Dict[str, Any]:
    row: Dict[str, Any] = {"id": card["id"], "column": column, "title": card["title"]}
    if card.get("tags"):
        row["tags"] = card["tags"]
    if card.get("assignees"):
        row["assignees"] = card["assignees"]
    if card.get("comments"):
        row["comments"] = len(card["comments"])
    return row


def _shown_card(card: Dict[str, Any]) -> Dict[str, Any]:
    """A card on the board the page draws: its texts, and how many comments it has."""
    shown: Dict[str, Any] = {"id": card["id"], "title": card["title"]}
    description = card.get("description") or ""
    if description:
        shown["excerpt"] = description[:SHOWN_EXCERPT]
        if len(description) > SHOWN_EXCERPT:
            shown["more"] = True
    if card.get("tags"):
        shown["tags"] = card["tags"]
    if card.get("assignees"):
        shown["assignees"] = card["assignees"]
    if card.get("comments"):
        shown["comments"] = len(card["comments"])
    return shown


def _columns(spec: Dict[str, Any]) -> List[Dict[str, Any]]:
    counts: Dict[str, int] = {}
    for card in spec["cards"]:
        counts[card["column"]] = counts.get(card["column"], 0) + 1
    return [{"name": column["name"], "id": column["id"], "cards": counts.get(column["id"], 0)} for column in spec["columns"]]


class BoardsExtension(KindExtension):
    kind = BOARD_KIND
    toolset = "boards"
    plugin = "datalayer-boards"
    version = __version__
    model = BoardModel
    where = "the card they have open"
    seeds = True
    # What draws a board in a conversation (`board_show`): datalayer_boards/view/, built by `npm run build:view`.
    view = "datalayer_boards"
    description = "Read and edit a board with the people who have it open."
    instructions = (
        "A board is columns, left to right, each holding cards, top to bottom. Read the board with board_read "
        "before editing. A column is named by its name, a card by its id (board_read gives both). Move a card "
        "with board_move_card, or one column over with board_move_card_right and board_move_card_left. Every "
        "edit is seen at once by everybody who has the board open. board_show draws the board in the "
        "conversation, for the person: call it when they ask to see the board, not to read it yourself."
    )

    def tools(self) -> Sequence[ToolSpec]:
        def placed(session: RoomSession, card_id: str) -> Dict[str, Any]:
            session.show({"card": card_id})
            return ops.card_place(_model(session).to_dict(), card_id)

        def columned(session: RoomSession, column_id: str) -> Dict[str, Any]:
            spec = _model(session).to_dict()
            names = [column["name"] for column in spec["columns"]]
            at = [column["id"] for column in spec["columns"]].index(column_id)
            return {"id": column_id, "name": names[at], "position": at + 1, "columns": names}

        async def read(
            room_id: RoomId,
            offset: Annotated[int, Field(description="The first card to list, from 0.")] = 0,
            limit: Annotated[int, Field(description="How many cards to list.")] = 50,
        ) -> Dict[str, Any]:
            """Read a board: its title, its columns and its cards, a page of cards at a time.

            Returns `title`, `description`, the `columns` left to right
            (`name`, `id`, how many `cards`), `total` (the cards of the
            board), the `cards` of the page in the order of the board (`id`,
            `column`, `title`, `tags`, `assignees`, how many `comments`), and
            `next_offset` when there are more cards. board_read_card gives a
            card's description and comments.
            """
            async with self.read(room_id) as session:
                spec = _model(session).to_dict()
                names = {column["id"]: column["name"] for column in spec["columns"]}
                # The board's order: column by column, each from its top.
                cards = [card for column in spec["columns"] for card in ops.cards_of(spec, column["id"])]
                positions = page(len(cards), offset, limit)
                out: Dict[str, Any] = {"title": spec["board"]["title"]}
                if spec["board"].get("description"):
                    out["description"] = spec["board"]["description"]
                out["columns"] = _columns(spec)
                out["total"] = len(cards)
                out["cards"] = [_row(cards[at], names[cards[at]["column"]]) for at in positions]
                if positions.stop < len(cards):
                    out["next_offset"] = positions.stop
                return out

        async def read_card(room_id: RoomId, card: CardRef) -> Dict[str, Any]:
            """Read one card in full.

            Returns its `id`, `title`, `column` (the column's name),
            `position` from the top (from 1), and its `description`, `tags`,
            `assignees` and `comments` (`id`, `author`, `at`, `text`) when it
            has them.
            """
            async with self.read(room_id) as session:
                return ops.card_details(_model(session).to_dict(), card)

        async def show(
            room_id: RoomId,
            card: Annotated[
                Optional[str],
                Field(description="A card to show open, with its description and comments: its id. The board alone when left out."),
            ] = None,
            max_cards: Annotated[
                int, Field(description="How many cards of each column the page holds.", ge=1, le=SHOWN_CARDS_MAX)
            ] = SHOWN_CARDS,
        ) -> CallToolResult:
            """Show a board to the person, drawn in the conversation as its columns and cards.

            For the person, where the conversation draws pages (MCP Apps).
            To read the board yourself, use board_read. The page holds the
            columns left to right with the first cards of each, opens a card
            (its description, its comments) and reads the board again by
            itself. Nothing is moved or edited there.

            Returns a sentence saying what is shown; the page is handed the
            board's `title` and `description`, its `columns` (`id`, `name`,
            `total`, their `cards`: `id`, `title`, an `excerpt`, `tags`,
            `assignees`, how many `comments`), `total`, and the `card` shown
            open when one is asked.
            """
            async with self.read(room_id) as session:
                spec = _model(session).to_dict()
                shown: Dict[str, Any] = {"title": spec["board"]["title"]}
                if spec["board"].get("description"):
                    shown["description"] = spec["board"]["description"]
                shown["columns"] = []
                for column in spec["columns"]:
                    cards = ops.cards_of(spec, column["id"])
                    shown["columns"].append(
                        {
                            "id": column["id"],
                            "name": column["name"],
                            "total": len(cards),
                            "cards": [_shown_card(each) for each in cards[:max_cards]],
                        }
                    )
                shown["total"] = len(spec["cards"])
                said = (
                    f"The board {spec['board']['title']!r} is shown to the person: "
                    f"{len(spec['columns'])} columns, {len(spec['cards'])} cards."
                )
                query: Dict[str, Any] = {"room_id": room_id, "max_cards": max_cards}
                if card is not None:
                    shown["card"] = ops.card_details(spec, card)
                    query["card"] = shown["card"]["id"]
                    said = f"The card {shown['card']['title']!r} of the board {spec['board']['title']!r} is shown to the person."
                return self.shown(said, shown, query)

        async def update(
            room_id: RoomId,
            title: Annotated[Optional[str], Field(description="The board's new title. Omit to keep it.")] = None,
            description: Annotated[
                Optional[str], Field(description="The board's new description; an empty text removes it. Omit to keep it.")
            ] = None,
        ) -> Dict[str, Any]:
            """Change the board's title or its description.

            Returns the `title` and the `description` now there.
            """
            async with self.write(room_id) as session:
                model = _model(session)
                model.update_board(title=title, description=description)
                session.show(None)
                meta = model.to_dict()["board"]
                return {"title": meta["title"], "description": meta.get("description", "")}

        async def create_card(
            room_id: RoomId,
            column: ColumnRef,
            title: Annotated[str, Field(description="The card's title.")],
            description: Annotated[Optional[str], Field(description="The card's description, in Markdown.")] = None,
            tags: Annotated[Optional[List[str]], Field(description="The card's tags: short texts.")] = None,
            assignees: Annotated[Optional[List[str]], Field(description="Who the card is given to: names.")] = None,
            position: Position = None,
        ) -> Dict[str, Any]:
            """Add a card to a column, at the bottom unless `position` says otherwise.

            Returns the card's `id`, its `title`, its `column` and its `position` from the top.
            """
            async with self.write(room_id) as session:
                card_id = _model(session).create_card(
                    column=column, title=title, description=description, tags=tags, assignees=assignees, position=position
                )
                return placed(session, card_id)

        async def update_card(
            room_id: RoomId,
            card: CardRef,
            title: Annotated[Optional[str], Field(description="The card's new title. Omit to keep it.")] = None,
            description: Annotated[
                Optional[str],
                Field(description="The card's new description, whole; an empty text removes it. Omit to keep it."),
            ] = None,
            tags: Annotated[Optional[List[str]], Field(description="The card's tags, all of them. Omit to keep them.")] = None,
            assignees: Annotated[
                Optional[List[str]], Field(description="Who the card is given to, all of them. Omit to keep them.")
            ] = None,
        ) -> Dict[str, Any]:
            """Change what a card says; what is not given stays. A description
            is changed only where it differs, so what somebody else is typing
            in it is kept.

            Returns the card's `id`, its `title`, its `column` and its `position`.
            """
            async with self.write(room_id) as session:
                card_id = _model(session).update_card(card, title=title, description=description, tags=tags, assignees=assignees)
                return placed(session, card_id)

        async def delete_card(room_id: RoomId, card: CardRef) -> Dict[str, Any]:
            """Delete a card, with its comments.

            Returns the `deleted` card (`id`, `title`, `column`, `position`) and `total`, the cards left.
            """
            async with self.write(room_id) as session:
                model = _model(session)
                spec = model.to_dict()
                deleted = ops.card_place(spec, ops.find_card(spec, card)["id"])
                model.delete_card(deleted["id"])
                return {"deleted": deleted, "total": len(spec["cards"]) - 1}

        async def move_card(room_id: RoomId, card: CardRef, column: ColumnRef, position: Position = None) -> Dict[str, Any]:
            """Move a card into a column, by the column's name: at the bottom unless `position` says otherwise.

            Returns the card's `id`, its `title`, the `column` it is in now and its `position` from the top.
            """
            async with self.write(room_id) as session:
                return placed(session, _model(session).move_card(card, column, position))

        async def move_card_right(room_id: RoomId, card: CardRef) -> Dict[str, Any]:
            """Move a card to the bottom of the column on the right of its own.

            Returns the card's `id`, its `title`, the `column` it is in now and its `position` from the top.
            """
            async with self.write(room_id) as session:
                return placed(session, _model(session).move_card_right(card))

        async def move_card_left(room_id: RoomId, card: CardRef) -> Dict[str, Any]:
            """Move a card to the bottom of the column on the left of its own.

            Returns the card's `id`, its `title`, the `column` it is in now and its `position` from the top.
            """
            async with self.write(room_id) as session:
                return placed(session, _model(session).move_card_left(card))

        async def reorder_card(
            room_id: RoomId,
            card: CardRef,
            position: Annotated[
                Union[int, str], Field(description="Where in its column: `top`, `bottom`, or a number counted from 1.")
            ],
        ) -> Dict[str, Any]:
            """Move a card to another position of its own column.

            Returns the card's `id`, its `title`, its `column` and its `position` from the top.
            """
            async with self.write(room_id) as session:
                return placed(session, _model(session).reorder_card(card, position))

        async def set_tags(room_id: RoomId, card: CardRef, tags: Labels) -> Dict[str, Any]:
            """Set a card's tags, all of them.

            Returns the card's `id` and the `tags` now there.
            """
            async with self.write(room_id) as session:
                model = _model(session)
                card_id = model.set_tags(card, tags)
                session.show({"card": card_id})
                return {"id": card_id, "tags": ops.find_card(model.to_dict(), card_id).get("tags", [])}

        async def add_comment(
            room_id: RoomId,
            card: CardRef,
            text: Annotated[str, Field(description="What to say, in Markdown.")],
        ) -> Dict[str, Any]:
            """Say something on a card, after what was said before. The comment is signed with your name.

            Returns the card's `id`, the `comment` (`id`, `author`, `at`, `text`) and `comments`, how many the card has.
            """
            async with self.write(room_id) as session:
                model = _model(session)
                model.add_comment(card, text, _author(session))
                spec = model.to_dict()
                found = ops.find_card(spec, card)
                session.show({"card": found["id"]})
                return {"id": found["id"], "comment": found["comments"][-1], "comments": len(found["comments"])}

        async def add_column(
            room_id: RoomId,
            name: Annotated[str, Field(description="The column's name: no other column has it.")],
            position: Annotated[
                Optional[Union[int, str]],
                Field(description="Where among the columns: `first`, `last`, or a number counted from 1. On the right when left out."),
            ] = None,
        ) -> Dict[str, Any]:
            """Add a column, on the right unless `position` says otherwise.

            Returns the column's `id`, its `name`, its `position` from the left and the names of the `columns`.
            """
            async with self.write(room_id) as session:
                return columned(session, _model(session).add_column(name, position))

        async def rename_column(
            room_id: RoomId,
            column: ColumnRef,
            name: Annotated[str, Field(description="The column's new name: no other column has it.")],
        ) -> Dict[str, Any]:
            """Give a column another name. Its cards stay.

            Returns the column's `id`, its `name`, its `position` from the left and the names of the `columns`.
            """
            async with self.write(room_id) as session:
                return columned(session, _model(session).rename_column(column, name))

        async def move_column(
            room_id: RoomId,
            column: ColumnRef,
            position: Annotated[
                Union[int, str],
                Field(description="Where to: `left` or `right` by one, `first`, `last`, or a number counted from 1."),
            ],
        ) -> Dict[str, Any]:
            """Move a column, with its cards, to another place among the columns.

            Returns the column's `id`, its `name`, its `position` from the left and the names of the `columns`.
            """
            async with self.write(room_id) as session:
                return columned(session, _model(session).move_column(column, position))

        async def delete_column(
            room_id: RoomId,
            column: ColumnRef,
            move_cards_to: Annotated[
                Optional[str], Field(description="The column its cards go to, by name. Needed when it holds cards, unless they are deleted.")
            ] = None,
            delete_cards: Annotated[bool, Field(description="Delete its cards with it.")] = False,
        ) -> Dict[str, Any]:
            """Delete a column. Its cards go to another column (`move_cards_to`), or are deleted with it (`delete_cards`).

            Returns the `deleted` column's name, the names of the `columns` left and `total`, the cards left.
            """
            async with self.write(room_id) as session:
                model = _model(session)
                name = ops.find_column(model.to_dict(), column)["name"]
                model.delete_column(column, move_cards_to=move_cards_to, delete_cards=delete_cards)
                spec = model.to_dict()
                return {"deleted": name, "columns": [each["name"] for each in spec["columns"]], "total": len(spec["cards"])}

        return [
            self.spec("read", read, "Read Board", read_only=True),
            self.spec("read_card", read_card, "Read Card", read_only=True),
            self.show_spec(show, "Show Board"),
            self.spec("update", update, "Update Board", destructive=True, idempotent=True),
            self.spec("create_card", create_card, "Create Card"),
            self.spec("update_card", update_card, "Update Card", destructive=True, idempotent=True),
            self.spec("delete_card", delete_card, "Delete Card", destructive=True),
            self.spec("move_card", move_card, "Move Card", idempotent=True),
            self.spec("move_card_right", move_card_right, "Move Card Right"),
            self.spec("move_card_left", move_card_left, "Move Card Left"),
            self.spec("reorder_card", reorder_card, "Reorder Card", idempotent=True),
            self.spec("set_tags", set_tags, "Set Card Tags", destructive=True, idempotent=True),
            self.spec("add_comment", add_comment, "Add Comment"),
            self.spec("add_column", add_column, "Add Column"),
            self.spec("rename_column", rename_column, "Rename Column", destructive=True, idempotent=True),
            self.spec("move_column", move_column, "Move Column"),
            self.spec("delete_column", delete_column, "Delete Column", destructive=True),
            *self.shared(),
        ]


def extension() -> BoardsExtension:
    """The `reactor.mcp.extensions` entry point: on the rooms of the process."""
    return BoardsExtension(discover_rooms())


__all__ = ["BoardsExtension", "extension"]
