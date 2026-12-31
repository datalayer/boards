# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""The boards API: list, read, write and delete boards.

Mounted under ``/boards`` by the host, and by any Reactor host that installed
this distribution, since the extension's Python plugin provides the same
router. The frontend plugin's ``backendUrl`` points here.

A board is written as YAML, the way it is stored: ``POST /boards`` and
``PUT /boards/{id}`` take the spec as the body, sent with
``Content-Type: application/yaml``, and its address as query parameters
(``collection``, ``slug``). Any other content type is refused (415), as is
YAML that is not a board (400, saying why). Reading answers JSON records
(``id``, ``collection``, ``slug``, ``spec``), the listing included.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi.responses import FileResponse, Response

from .spec import BOARD_CONTENT_TYPE, InvalidBoard, is_board_media_type, load_board
from .storage import BoardNotFound, BoardStore, InvalidBoardId, StoreBusy, split_id

#: The request body a write documents: the spec, as YAML text.
_YAML_BODY = {"requestBody": {"required": True, "content": {BOARD_CONTENT_TYPE: {"schema": {"type": "string"}}}}}

_COLLECTION = "The family, or empty for a standalone board."
_SLUG = "The address segment: lowercase, digits, - _ ."


async def _raw_body(request: Request) -> bytes:
    """The request's bytes as sent: FastAPI does not parse them, so the route can say why it refuses them."""
    return await request.body()


def _sent_board(body: bytes, content_type: str | None) -> dict[str, Any]:
    """The board a write carries: YAML (415 otherwise), and a board (400 saying why not)."""
    if not is_board_media_type(content_type):
        raise HTTPException(status_code=415, detail=f"A board is sent as YAML (Content-Type: {BOARD_CONTENT_TYPE}).")
    try:
        return load_board(body)
    except InvalidBoard as error:
        raise HTTPException(status_code=400, detail=f"Not a board: {error}") from error


# The page and the JSON share an address, told apart by ``Accept``: a browser
# that cached the page it navigated to answered the app's own fetch with it.
_ONE_ADDRESS_TWO_ANSWERS = {"Vary": "Accept", "Cache-Control": "no-cache"}


def _wants_html(request: Request) -> bool:
    """A browser navigating, as opposed to a client fetching JSON.

    A navigation says ``text/html`` first; ``fetch`` says ``*/*`` or
    ``application/json``. Only the first preference is read, so a client that
    lists both in some order it did not think about is still answered JSON.
    """
    accept = request.headers.get("accept", "")
    return accept.split(",", 1)[0].strip().lower().startswith("text/html")


def build_boards_router(store: BoardStore, ui_index: Path | None = None) -> APIRouter:
    """The API, and — given the interface's ``index.html`` — its addresses.

    A board's address lives under the same ``/boards`` prefix as the API,
    because the address *is* the board's identity. When the host serves an
    interface, a navigation (``Accept: text/html``) gets that interface; the
    interface reads the address and shows the board.
    """
    router = APIRouter(prefix="/boards", tags=["boards"])

    @router.get("")
    def list_boards() -> list[dict[str, Any]]:
        return [record.to_dict() for record in store.list()]

    @router.get("/{identifier:path}", response_model=None)
    def get_board(identifier: str, request: Request, response: Response) -> dict[str, Any] | Response:
        response.headers["Vary"] = "Accept"
        if ui_index is not None and _wants_html(request):
            # One address, two answers: a cache must not hand the page to a fetch for the JSON.
            return FileResponse(ui_index, headers=_ONE_ADDRESS_TWO_ANSWERS)
        try:
            return store.get(identifier).to_dict()
        except InvalidBoard as error:
            raise HTTPException(status_code=422, detail=f"The file of {identifier} is not a board: {error}") from error
        except InvalidBoardId as error:
            raise HTTPException(status_code=400, detail=f"Not a board id: {error}") from error
        except StoreBusy as error:
            raise HTTPException(status_code=503, detail=str(error), headers={"Retry-After": "1"}) from error
        except BoardNotFound as error:
            raise HTTPException(status_code=404, detail=f"No board {identifier}") from error

    @router.post("", status_code=201, openapi_extra=_YAML_BODY)
    def create_board(
        slug: str = Query(default="", description=f"{_SLUG} Required."),
        collection: str = Query(default="", description=_COLLECTION),
        body: bytes = Depends(_raw_body),
        content_type: str | None = Header(None),
    ) -> dict[str, Any]:
        """Add a board at ``collection/slug``: the body is its spec, as YAML.

        The slug is checked here rather than by FastAPI, so a client sending
        something other than YAML hears that first (415), not a missing slug.
        """
        spec = _sent_board(body, content_type)
        if not slug:
            raise HTTPException(status_code=400, detail="A board is added at an address: ?slug=… (and ?collection=…).")
        try:
            return store.put(collection, slug, spec).to_dict()
        except InvalidBoardId as error:
            raise HTTPException(status_code=400, detail=f"Not a board id: {error}") from error
        except StoreBusy as error:
            raise HTTPException(status_code=503, detail=str(error), headers={"Retry-After": "1"}) from error

    @router.put("/{identifier:path}", openapi_extra=_YAML_BODY)
    def replace_board(
        identifier: str,
        slug: str | None = Query(default=None, description=f"{_SLUG} Omitted: the board's own."),
        collection: str | None = Query(default=None, description=f"{_COLLECTION} Omitted: the board's own."),
        body: bytes = Depends(_raw_body),
        content_type: str | None = Header(None),
    ) -> dict[str, Any]:
        """Replace a board's spec (the body, as YAML) — and move it, when the query names another address.

        A rename is a PUT whose ``slug`` or ``collection`` differs from the
        identifier's. The new record is written first and the old one removed
        after, so a failure on the way leaves the board where it was rather
        than nowhere.
        """
        spec = _sent_board(body, content_type)
        try:
            own_collection, own_slug = split_id(identifier)
            target_collection = own_collection if collection is None else collection
            target_slug = own_slug if slug is None else slug
            # One change under one lock: no other write lands between the two.
            with store.locked():
                store.get(identifier)
                record = store.put(target_collection, target_slug, spec)
                if record.id != identifier:
                    store.delete(identifier)
            return record.to_dict()
        except InvalidBoardId as error:
            raise HTTPException(status_code=400, detail=f"Not a board id: {error}") from error
        except StoreBusy as error:
            raise HTTPException(status_code=503, detail=str(error), headers={"Retry-After": "1"}) from error
        except BoardNotFound as error:
            raise HTTPException(status_code=404, detail=f"No board {identifier}") from error

    @router.delete("/{identifier:path}", status_code=204)
    def delete_board(identifier: str) -> None:
        try:
            store.delete(identifier)
        except InvalidBoardId as error:
            raise HTTPException(status_code=400, detail=f"Not a board id: {error}") from error
        except StoreBusy as error:
            raise HTTPException(status_code=503, detail=str(error), headers={"Retry-After": "1"}) from error
        except BoardNotFound as error:
            raise HTTPException(status_code=404, detail=f"No board {identifier}") from error

    return router
