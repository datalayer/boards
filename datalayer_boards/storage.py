# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""Where boards live on disk: one ``.board`` file per board, in one directory.

A board is data, so its storage is the plainest thing that holds data: a file
named after the board, in a directory the operator can back up, version and
read with ``cat``. No database, because a board does not need one and
a dependency it does not need is one more thing to install before the first
card is on screen.

Addresses follow the frontend's: a board of a family is ``family/slug.board``,
a standalone one ``slug.board``. The id the API speaks is the address without
the extension.

A ``.board`` file holds YAML, because a board is written and read by people
as much as by programs (:mod:`datalayer_boards.spec` says what it holds). A
file that is not a board is not listed, and reading it says why.

Writes are serialised: every write takes the lock of the folder, an OS file
lock, so two processes on one folder wait for each other too. The lock file
is not in the folder: it is in a place of the person's own
(``~/.datalayer/locks/boards``, or under ``$DATALAYER_LOCKS_DIR``), named
from the folder's real path, so every process on a folder meets the one
lock whatever state directory it was given, and nothing is written in the
folder for it. The wait is bounded (`LOCK_TIMEOUT`), so nothing can wait forever
on a lock: a write that cannot have it fails with `StoreBusy`. The lock is
reentrant within a thread, so a write made while holding it (a rename's put
then delete) does not lock itself out. Reads take no lock: a board is
written beside and renamed over, so a reader never sees half of one.

Saving keeps backups: before a board is replaced, the version being replaced
is copied to ``.backups/<collection or ->/<slug>/<UTC time>.board`` when its
last backup is a minute old or more (`BACKUP_EVERY`), and before a board is
deleted it is always copied there. The newest `BACKUP_KEEP` of a board are
kept. ``.``-names are never board addresses, so neither the lock nor the
backups can be taken for a board.
"""

from __future__ import annotations

import hashlib
import os
import shutil
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from functools import lru_cache
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterator

from .spec import BOARD_SUFFIX, InvalidBoard, checked_board, dump_board, load_board, normalize_board

#: Where boards are kept when nothing says otherwise.
DEFAULT_BOARDS_DIR = Path(os.environ.get("DATALAYER_BOARDS_DIR", "~/.datalayer/boards")).expanduser()

_SEGMENT = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$")


#: The environment variable that names the store's state directory.
STATE_DIR_VARIABLE = "DATALAYER_BOARDS_STATE_DIR"
#: The variable that names where the locks of every folder are, else `DEFAULT_LOCKS_DIR`.
LOCKS_DIR_VARIABLE = "DATALAYER_LOCKS_DIR"
#: Where the locks are: a place of the person's own, never a folder of boards.
DEFAULT_LOCKS_DIR = "~/.datalayer/locks"
#: How long a write waits for the lock before it gives up (seconds).
LOCK_TIMEOUT = 10.0
#: Where backups go, in the store's state directory; never a board address.
BACKUP_DIR = ".backups"
#: The least time between two backups of one board (seconds).
BACKUP_EVERY = 60.0
#: How many backups of one board are kept, the newest.
BACKUP_KEEP = 200


class StoreBusy(TimeoutError):
    """The store's lock was not had in time: another write holds it."""


try:  # POSIX
    import fcntl

    def _try_lock(handle: Any) -> bool:
        try:
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except BlockingIOError:
            return False

    def _unlock(handle: Any) -> None:
        fcntl.flock(handle.fileno(), fcntl.LOCK_UN)

except ImportError:  # Windows
    import msvcrt

    def _try_lock(handle: Any) -> bool:
        try:
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            return True
        except OSError:
            return False

    def _unlock(handle: Any) -> None:
        handle.seek(0)
        msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)


#: Per lock file: the thread holding it, how deep, and the open handle.
_HELD: dict[Path, tuple[int, int, Any]] = {}
_HELD_GUARD = threading.Lock()


@lru_cache(maxsize=256)
def _lock_file(directory: str, root: str) -> Path:
    name = hashlib.sha256(str(Path(directory).resolve()).encode("utf-8")).hexdigest()[:32]
    return Path(root).expanduser() / "boards" / f"{name}.lock"


def lock_path(directory: Path) -> Path:
    """The lock file of a folder of boards: one for the folder's real path, outside the folder.

    Every process on the folder finds the same file, whatever state directory
    it keeps its backups and rooms in.
    """
    return _lock_file(str(directory), os.environ.get(LOCKS_DIR_VARIABLE) or DEFAULT_LOCKS_DIR)


@contextmanager
def directory_lock(directory: Path, timeout: float = LOCK_TIMEOUT) -> Iterator[None]:
    """The lock of a folder of boards: exclusive, reentrant in a thread, bounded wait.

    ``directory`` is the folder of boards; its lock file is `lock_path` of it.
    """
    path = lock_path(directory)
    path.parent.mkdir(parents=True, exist_ok=True)
    me = threading.get_ident()
    with _HELD_GUARD:
        held = _HELD.get(path)
        if held is not None and held[0] == me:
            _HELD[path] = (me, held[1] + 1, held[2])
            reentered = True
        else:
            reentered = False
    if reentered:
        try:
            yield
        finally:
            with _HELD_GUARD:
                owner, depth, handle = _HELD[path]
                _HELD[path] = (owner, depth - 1, handle)
        return
    handle = open(path, "a+")  # noqa: SIM115 - held until released below
    deadline = time.monotonic() + timeout
    while not _try_lock(handle):
        if time.monotonic() >= deadline:
            handle.close()
            raise StoreBusy(f"The boards in {directory} are being written by another process; try again.")
        time.sleep(0.02)
    with _HELD_GUARD:
        _HELD[path] = (me, 1, handle)
    try:
        yield
    finally:
        with _HELD_GUARD:
            del _HELD[path]
        try:
            _unlock(handle)
        finally:
            handle.close()


def _address_of(directory: Path, path: Path) -> tuple[str, str] | None:
    """``(collection, slug)`` of a file in the store, ``None`` deeper than an address can say."""
    parts = path.relative_to(directory).with_suffix("").parts
    if len(parts) > 2:
        return None
    return (parts[0], parts[1]) if len(parts) == 2 else ("", parts[0])


def _in_hidden_folder(directory: Path, path: Path) -> bool:
    """Under a ``.``-folder of the store (its backups): not a board."""
    return any(part.startswith(".") for part in path.relative_to(directory).parts[:-1])


class BoardNotFound(KeyError):
    """No board at that id."""


class InvalidBoardId(ValueError):
    """An id that could reach outside the directory, or is not an address."""


@dataclass(frozen=True)
class BoardRecord:
    """One stored board, as the API returns it."""

    id: str
    collection: str
    slug: str
    spec: dict[str, Any]

    def to_dict(self) -> dict[str, Any]:
        return {"id": self.id, "collection": self.collection, "slug": self.slug, "spec": self.spec}


def board_id(collection: str, slug: str) -> str:
    return f"{collection}/{slug}" if collection else slug


def split_id(identifier: str) -> tuple[str, str]:
    """``family/slug`` → ``("family", "slug")``; ``slug`` → ``("", "slug")``.

    Every segment is checked against a strict pattern before it becomes part
    of a path: this is the only defence between a URL and the filesystem, so
    ``..``, absolute paths and separators are refused rather than resolved.
    """
    parts = identifier.strip("/").split("/")
    if len(parts) > 2 or not all(_SEGMENT.match(part) for part in parts):
        raise InvalidBoardId(identifier)
    return (parts[0], parts[1]) if len(parts) == 2 else ("", parts[0])


class BoardStore:
    """The directory of boards.

    What the store keeps beside the boards (the backups, the rooms of open
    boards) is in its state directory: ``state_directory``, else
    ``$DATALAYER_BOARDS_STATE_DIR``, else the directory of boards itself. A
    state directory elsewhere leaves a folder of boards with its board files only.
    """

    def __init__(self, directory: Path | str | None = None, state_directory: Path | str | None = None) -> None:
        # The environment is the store's business, not each caller's: the
        # extension constructs a store with no arguments when a host discovers
        # it, and it must land in the same directory `--boards-dir` chose.
        chosen = directory or os.environ.get("DATALAYER_BOARDS_DIR")
        self.directory = Path(chosen).expanduser() if chosen else DEFAULT_BOARDS_DIR
        state = state_directory or os.environ.get(STATE_DIR_VARIABLE)
        #: Where the backups and the rooms are kept.
        self.state_directory = Path(state).expanduser() if state else self.directory

    def _path(self, identifier: str) -> Path:
        collection, slug = split_id(identifier)
        name = f"{slug}{BOARD_SUFFIX}"
        return self.directory / collection / name if collection else self.directory / name

    def list(self) -> list[BoardRecord]:
        if not self.directory.is_dir():
            return []
        records: list[BoardRecord] = []
        for path in sorted(self.directory.rglob(f"*{BOARD_SUFFIX}")):
            if _in_hidden_folder(self.directory, path):
                continue  # the backups, never boards
            address = _address_of(self.directory, path)
            if address is None:
                continue  # deeper than an address can say; not ours
            collection, slug = address
            try:
                spec = load_board(path.read_bytes())
            except InvalidBoard:
                continue  # not a board: reading it by its id says why
            records.append(BoardRecord(board_id(collection, slug), collection, slug, spec))
        return records

    def get(self, identifier: str) -> BoardRecord:
        path = self._path(identifier)
        if not path.is_file():
            raise BoardNotFound(identifier)
        collection, slug = split_id(identifier)
        return BoardRecord(board_id(collection, slug), collection, slug, load_board(path.read_bytes()))

    @contextmanager
    def locked(self) -> Iterator[None]:
        """The store's write lock, for several writes that are one change (a rename)."""
        with directory_lock(self.directory):
            yield

    def _backup_folder(self, identifier: str) -> Path:
        collection, slug = split_id(identifier)
        return self.state_directory / BACKUP_DIR / (collection or "-") / slug

    def backups(self, identifier: str) -> list[Path]:
        """A board's backups, oldest first."""
        folder = self._backup_folder(identifier)
        return sorted(folder.glob(f"*{BOARD_SUFFIX}")) if folder.is_dir() else []

    def _backup(self, identifier: str, path: Path, *, always: bool) -> None:
        """Copy the board about to be replaced or deleted, at most once a minute unless `always`."""
        if not path.is_file():
            return
        existing = self.backups(identifier)
        if not always and existing and time.time() - existing[-1].stat().st_mtime < BACKUP_EVERY:
            return
        folder = self._backup_folder(identifier)
        folder.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        shutil.copy2(path, folder / f"{stamp}{BOARD_SUFFIX}")
        # copy2 keeps the board's time; the backup's own time says when it was taken.
        os.utime(folder / f"{stamp}{BOARD_SUFFIX}")
        for old in self.backups(identifier)[:-BACKUP_KEEP]:
            old.unlink()

    def put(self, collection: str, slug: str, spec: dict[str, Any]) -> BoardRecord:
        """Write a board at its address. What is written is checked first: a store holds boards only."""
        spec = normalize_board(checked_board(spec))
        identifier = board_id(collection, slug)
        path = self._path(identifier)
        with self.locked():
            path.parent.mkdir(parents=True, exist_ok=True)
            self._backup(identifier, path, always=False)
            # Written beside and renamed over: a reader listing the directory never
            # sees half a board, and a crash mid-write leaves the old one intact.
            temporary = path.with_suffix(f"{BOARD_SUFFIX}.tmp")
            temporary.write_text(dump_board(spec), encoding="utf-8")
            temporary.replace(path)
        return BoardRecord(identifier, collection, slug, spec)

    def delete(self, identifier: str) -> None:
        path = self._path(identifier)
        with self.locked():
            if not path.is_file():
                raise BoardNotFound(identifier)
            self._backup(identifier, path, always=True)
            path.unlink()
