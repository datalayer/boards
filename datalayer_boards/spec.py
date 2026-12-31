# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""A board as data: what a ``.board`` file says, and how it is read and written.

A board is three things, in this order in its file::

    board:                      # what the board is
      title: Product launch
      description: What it takes to ship.
    columns:                    # the columns, left to right
      - id: backlog
        name: Backlog
    cards:                      # the cards, each in a column
      - id: card-pricing
        column: backlog
        title: Decide the pricing page
        description: ...
        tags: [marketing]
        assignees: [Ada]
        comments:
          - id: m-1
            author: Grace
            at: 2026-03-02T09:30:00Z
            text: ...

**Order is the order written.** The columns are read left to right as they
are listed; the cards of one column from top to bottom as they are listed.
There is no ``order`` number to keep in step: moving a card in the file is
moving its lines, or changing its ``column``.

**Ids are stable.** A column and a card keep their id when they are renamed
or moved, so a link to a card, a comment on it and a person looking at it
all survive a move.

The same rules are written as a JSON Schema (``board.schema.json``, served
by :func:`board_schema`) and checked by :func:`board_issues`, whose sentences
are word for word the ones ``@datalayer/boards`` says: a file refused by one
is refused by the other, for the same reason.
"""

from __future__ import annotations

import json
import re
import secrets
from datetime import datetime, timezone
from functools import lru_cache
from importlib import resources
from typing import Any

import yaml
from pydantic import BaseModel, ConfigDict, Field

#: The extension of a board file. The file holds YAML.
BOARD_SUFFIX = ".board"
#: What a board is sent as.
BOARD_CONTENT_TYPE = "application/yaml"
#: The media types a board may be sent as: YAML's, the registered one first.
BOARD_MEDIA_TYPES = frozenset({"application/yaml", "application/x-yaml", "text/yaml"})

ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
TIME_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$")

TITLE_MAX = 200
COLUMN_NAME_MAX = 100
CARD_TITLE_MAX = 300
LABEL_MAX = 50
AUTHOR_MAX = 100

_BOARD_KEYS = ("board", "columns", "cards")
_META_KEYS = ("title", "description")
_COLUMN_KEYS = ("id", "name")
_CARD_KEYS = ("id", "column", "title", "description", "tags", "assignees", "comments")
_COMMENT_KEYS = ("id", "author", "at", "text")

_ID_RULE = "is a lowercase id: letters, digits, `-` and `_`, 64 at most."
_DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz"


class InvalidBoard(ValueError):
    """Text that is not a board: not YAML, or not what a board is. The message says why."""


# -- Models -------------------------------------------------------------------


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Comment(_Model):
    """What somebody said on a card, and when."""

    id: str
    author: str
    at: str
    text: str


class Card(_Model):
    """A card: in one column, with what it is about and what was said on it."""

    id: str
    column: str
    title: str
    description: str = ""
    tags: list[str] = Field(default_factory=list)
    assignees: list[str] = Field(default_factory=list)
    comments: list[Comment] = Field(default_factory=list)


class Column(_Model):
    """A column of the board."""

    id: str
    name: str


class BoardMeta(_Model):
    """What the board is."""

    title: str
    description: str = ""


class Board(_Model):
    """A board, typed. ``Board.from_spec`` checks; ``to_spec`` gives the plain data back."""

    board: BoardMeta
    columns: list[Column] = Field(default_factory=list)
    cards: list[Card] = Field(default_factory=list)

    @classmethod
    def from_spec(cls, spec: Any) -> "Board":
        return cls.model_validate(checked_board(spec))

    @classmethod
    def from_yaml(cls, text: bytes | str) -> "Board":
        return cls.model_validate(load_board(text))

    def to_spec(self) -> dict[str, Any]:
        return normalize_board(self.model_dump())

    def to_yaml(self) -> str:
        return dump_board(self.to_spec())

    def cards_of(self, column: str) -> list[Card]:
        """The cards of a column, top to bottom."""
        return [card for card in self.cards if card.column == column]


# -- Ids and times ------------------------------------------------------------


def _base36(number: int) -> str:
    out = ""
    while True:
        number, digit = divmod(number, 36)
        out = _DIGITS[digit] + out
        if number == 0:
            return out


def new_id(prefix: str) -> str:
    """An id for something new: ``card-1x9k2f0a``."""
    return f"{prefix}-{_base36(secrets.randbits(40)).rjust(8, '0')}"


def new_card_id() -> str:
    return new_id("card")


def new_comment_id() -> str:
    return new_id("m")


def slug_of(text: str) -> str:
    """A text as an id: ``In progress`` is ``in-progress``. Empty when nothing of it can be one."""
    return re.sub(r"[^a-z0-9]+", "-", text.strip().lower()).strip("-")[:48].strip("-")


def column_id_for(name: str, taken: set[str] | frozenset[str]) -> str:
    """The id of a new column named ``name``: its slug, numbered when taken."""
    base = slug_of(name) or "column"
    candidate, number = base, 2
    while candidate in taken:
        candidate = f"{base}-{number}"
        number += 1
    return candidate


def now() -> str:
    """This moment, as a comment's ``at`` says it: UTC, to the second."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# -- Checking -----------------------------------------------------------------


def _is_text(value: Any, most: int | None = None) -> bool:
    return isinstance(value, str) and len(value) >= 1 and (most is None or len(value) <= most)


def _is_id(value: Any) -> bool:
    return isinstance(value, str) and ID_PATTERN.match(value) is not None


def _unknown(issues: list[str], value: dict[str, Any], known: tuple[str, ...], where: str) -> None:
    for key in value:
        if key not in known:
            issues.append(f"Unknown key `{key}` in {where}.")


def _labels_issue(value: Any) -> bool:
    return not (
        isinstance(value, list)
        and all(_is_text(each, LABEL_MAX) for each in value)
        and len(set(value)) == len(value)
    )


def board_issues(data: Any) -> list[str]:
    """Why ``data`` is not a board, a sentence each, in the order of the file. Empty for a board."""
    if not isinstance(data, dict):
        return ["A board is a mapping with `board`, `columns` and `cards`."]
    issues: list[str] = []
    _unknown(issues, data, _BOARD_KEYS, "the board")

    meta = data.get("board")
    if not isinstance(meta, dict):
        issues.append("`board` is a mapping with a `title`.")
    else:
        _unknown(issues, meta, _META_KEYS, "`board`")
        if not _is_text(meta.get("title"), TITLE_MAX):
            issues.append(f"`board.title` is a text of 1 to {TITLE_MAX} characters.")
        if "description" in meta and not isinstance(meta["description"], str):
            issues.append("`board.description` is a text.")

    columns = data.get("columns")
    column_ids: set[str] = set()
    if not isinstance(columns, list):
        issues.append("`columns` is a list.")
    else:
        for at, column in enumerate(columns):
            where = f"`columns[{at}]`"
            if not isinstance(column, dict):
                issues.append(f"{where} is a mapping with `id` and `name`.")
                continue
            _unknown(issues, column, _COLUMN_KEYS, where)
            identifier = column.get("id")
            if not _is_id(identifier):
                issues.append(f"`columns[{at}].id` {_ID_RULE}")
            elif identifier in column_ids:
                issues.append(f"`columns[{at}].id` repeats `{identifier}`: a column id is unique.")
            else:
                column_ids.add(identifier)
            if not _is_text(column.get("name"), COLUMN_NAME_MAX):
                issues.append(f"`columns[{at}].name` is a text of 1 to {COLUMN_NAME_MAX} characters.")

    cards = data.get("cards")
    if not isinstance(cards, list):
        issues.append("`cards` is a list.")
        return issues
    card_ids: set[str] = set()
    for at, card in enumerate(cards):
        where = f"`cards[{at}]`"
        if not isinstance(card, dict):
            issues.append(f"{where} is a mapping with `id`, `column` and `title`.")
            continue
        _unknown(issues, card, _CARD_KEYS, where)
        identifier = card.get("id")
        if not _is_id(identifier):
            issues.append(f"`cards[{at}].id` {_ID_RULE}")
        elif identifier in card_ids:
            issues.append(f"`cards[{at}].id` repeats `{identifier}`: a card id is unique.")
        else:
            card_ids.add(identifier)
        column = card.get("column")
        if not _is_id(column):
            issues.append(f"`cards[{at}].column` {_ID_RULE}")
        elif isinstance(columns, list) and column not in column_ids:
            issues.append(f"`cards[{at}].column` names no column: `{column}`.")
        if not _is_text(card.get("title"), CARD_TITLE_MAX):
            issues.append(f"`cards[{at}].title` is a text of 1 to {CARD_TITLE_MAX} characters.")
        if "description" in card and not isinstance(card["description"], str):
            issues.append(f"`cards[{at}].description` is a text.")
        for key in ("tags", "assignees"):
            if key in card and _labels_issue(card[key]):
                issues.append(f"`cards[{at}].{key}` is a list of distinct texts of 1 to {LABEL_MAX} characters.")
        if "comments" not in card:
            continue
        comments = card["comments"]
        if not isinstance(comments, list):
            issues.append(f"`cards[{at}].comments` is a list.")
            continue
        comment_ids: set[str] = set()
        for index, comment in enumerate(comments):
            here = f"`cards[{at}].comments[{index}]`"
            if not isinstance(comment, dict):
                issues.append(f"{here} is a mapping with `id`, `author`, `at` and `text`.")
                continue
            _unknown(issues, comment, _COMMENT_KEYS, here)
            identifier = comment.get("id")
            if not _is_id(identifier):
                issues.append(f"`cards[{at}].comments[{index}].id` {_ID_RULE}")
            elif identifier in comment_ids:
                issues.append(f"`cards[{at}].comments[{index}].id` repeats `{identifier}`: a comment id is unique in its card.")
            else:
                comment_ids.add(identifier)
            if not _is_text(comment.get("author"), AUTHOR_MAX):
                issues.append(f"`cards[{at}].comments[{index}].author` is a text of 1 to {AUTHOR_MAX} characters.")
            moment = comment.get("at")
            if not (isinstance(moment, str) and TIME_PATTERN.match(moment)):
                issues.append(f"`cards[{at}].comments[{index}].at` is a time as `2026-01-31T09:30:00Z`.")
            if not _is_text(comment.get("text")):
                issues.append(f"`cards[{at}].comments[{index}].text` is a text.")
    return issues


def checked_board(data: Any) -> dict[str, Any]:
    """``data`` when it is a board; :class:`InvalidBoard` with the first reason otherwise."""
    issues = board_issues(data)
    if issues:
        raise InvalidBoard(issues[0])
    return data


# -- The written form ---------------------------------------------------------


def _ordered(value: dict[str, Any], keys: tuple[str, ...]) -> dict[str, Any]:
    return {key: value[key] for key in keys if key in value}


def _card_as_written(card: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {"id": card["id"], "column": card["column"], "title": card["title"]}
    if card.get("description"):
        out["description"] = card["description"]
    for key in ("tags", "assignees"):
        if card.get(key):
            out[key] = list(card[key])
    if card.get("comments"):
        out["comments"] = [_ordered(comment, _COMMENT_KEYS) for comment in card["comments"]]
    return out


def normalize_board(spec: dict[str, Any]) -> dict[str, Any]:
    """A board as it is written: its keys in their order, what is empty left out, and
    the cards grouped by column, the columns in their order. The cards of a
    column keep the order they had. What a board says does not change."""
    meta = {"title": spec["board"]["title"]}
    if spec["board"].get("description"):
        meta["description"] = spec["board"]["description"]
    columns = [_ordered(column, _COLUMN_KEYS) for column in spec["columns"]]
    place = {column["id"]: at for at, column in enumerate(columns)}
    cards = sorted(spec["cards"], key=lambda card: place.get(card["column"], len(place)))
    return {"board": meta, "columns": columns, "cards": [_card_as_written(card) for card in cards]}


class _BoardLoader(yaml.SafeLoader):
    """YAML as a board reads it: a time stays the text it is written as, and only
    ``true`` and ``false`` are booleans (YAML 1.2), so that ``yes`` and ``on`` are words."""


class _BoardDumper(yaml.SafeDumper):
    """YAML as a board is written: lists indented under their key, text over several lines as a literal block."""

    def increase_indent(self, flow: bool = False, indentless: bool = False) -> None:  # noqa: ARG002
        return super().increase_indent(flow, False)


def _plain_scalars(resolver: Any) -> None:
    resolver.yaml_implicit_resolvers = {
        first: [(tag, pattern) for tag, pattern in pairs if tag not in ("tag:yaml.org,2002:timestamp", "tag:yaml.org,2002:bool")]
        for first, pairs in resolver.yaml_implicit_resolvers.items()
    }
    resolver.add_implicit_resolver("tag:yaml.org,2002:bool", re.compile(r"^(?:true|True|TRUE|false|False|FALSE)$"), list("tTfF"))


_plain_scalars(_BoardLoader)
_plain_scalars(_BoardDumper)


def _text(dumper: yaml.SafeDumper, value: str) -> yaml.ScalarNode:
    if "\n" in value:
        return dumper.represent_scalar("tag:yaml.org,2002:str", value, style="|")
    return dumper.represent_scalar("tag:yaml.org,2002:str", value)


_BoardDumper.add_representer(str, _text)


def dump_board(spec: dict[str, Any]) -> str:
    """A board as YAML, in its written form (:func:`normalize_board`)."""
    return yaml.dump(normalize_board(spec), Dumper=_BoardDumper, sort_keys=False, allow_unicode=True, width=1000)


def load_board(raw: bytes | str) -> dict[str, Any]:
    """A board read from YAML and checked; :class:`InvalidBoard` says why not."""
    try:
        text = raw.decode("utf-8") if isinstance(raw, bytes) else raw
    except UnicodeDecodeError as error:
        raise InvalidBoard(f"A board is UTF-8 text: {error}.") from error
    try:
        spec = yaml.load(text, Loader=_BoardLoader)  # noqa: S506 - a SafeLoader subclass
    except yaml.YAMLError as error:
        mark = getattr(error, "problem_mark", None)
        where = f" (line {mark.line + 1}, column {mark.column + 1})" if mark is not None else ""
        problem = getattr(error, "problem", None) or str(error)
        raise InvalidBoard(f"Not YAML{where}: {problem}.") from error
    return checked_board(spec)


def is_board_media_type(content_type: str | None) -> bool:
    return (content_type or "").split(";", 1)[0].strip().lower() in BOARD_MEDIA_TYPES


@lru_cache(maxsize=1)
def board_schema() -> dict[str, Any]:
    """The JSON Schema of a board: the file ``@datalayer/boards`` ships too."""
    return json.loads(resources.files(__package__).joinpath("board.schema.json").read_text(encoding="utf-8"))


#: The columns a new board starts with.
STARTER_COLUMNS = (("todo", "To do"), ("doing", "In progress"), ("done", "Done"))


def starter_board(title: str, description: str = "") -> dict[str, Any]:
    """A new board: three columns, no card."""
    meta: dict[str, Any] = {"title": title}
    if description:
        meta["description"] = description
    return {
        "board": meta,
        "columns": [{"id": identifier, "name": name} for identifier, name in STARTER_COLUMNS],
        "cards": [],
    }
