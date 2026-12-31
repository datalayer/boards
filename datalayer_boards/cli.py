# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""``datalayer boards``: the boards command group, and the ``boards`` script.

Two doors to the same commands. Installed beside the Datalayer CLI, this
distribution advertises a plugin under the ``datalayer.cli`` entry-point group
and the ``datalayer`` command gains a ``boards`` group. On its own, ``boards``
runs the same group.

    datalayer boards server             # the API and the interface, one origin
    datalayer boards server plan.board  # load and open one board file
    datalayer boards new plan.board     # a new board: three columns, no card
    datalayer boards check plan.board   # whether a file is a board, and why not
    datalayer boards ls                 # what the store holds
    datalayer boards show <id>
    datalayer boards delete <id>
"""

from __future__ import annotations

import json
import os
import re
import tempfile
import webbrowser
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator, Optional

import typer
from reactor import PluginManifest

from .__version__ import __version__
from .ops import board_outline
from .spec import BOARD_SUFFIX, InvalidBoard, dump_board, load_board, starter_board
from .storage import STATE_DIR_VARIABLE, BoardNotFound, BoardStore, InvalidBoardId, split_id

app = typer.Typer(
    name="boards",
    help="Serve, list and look at kanban boards described as data.",
    no_args_is_help=True,
)

DEFAULT_PORT = 8798
_SLUG_CHARACTER = re.compile(r"[^a-z0-9._-]+")


def _store(boards_dir: Optional[Path]) -> BoardStore:
    return BoardStore(boards_dir)


def _load_board(path: Path) -> dict[str, Any]:
    """Read a board file, whatever its name; says why it is not a board."""
    try:
        return load_board(path.read_bytes())
    except OSError as error:
        raise ValueError(f"Could not read {path}: {error}") from error
    except InvalidBoard as error:
        raise ValueError(f"{path} is not a board: {error}") from error


def _file_slug(path: Path) -> str:
    """Turn a filename into the same conservative address the store accepts."""
    slug = _SLUG_CHARACTER.sub("-", path.stem.lower()).strip("-._")
    return (slug or "board")[:64]


@contextmanager
def _serving_sandbox(host: str) -> Iterator[Any]:
    """The agent's code sandbox for as long as the command serves, its start waited for.

    Jupyter that does not answer within reactor's ``STARTUP_TIMEOUT`` ends the
    command with the reason (exit code 1), as does an interface refused a sandbox.
    """
    from reactor.sandbox import SANDBOX_TOOLS, SandboxUnavailable, start_local_sandbox

    folder = Path.cwd().resolve()
    typer.secho(f"Starting Jupyter in {folder} for the agent beside the boards ...", fg=typer.colors.CYAN, err=True)
    try:
        sandbox = start_local_sandbox(folder, host=host)
    except SandboxUnavailable as error:
        typer.secho(str(error), fg=typer.colors.RED, err=True)
        raise typer.Exit(1) from error
    typer.secho(
        f"The agent's code sandbox: a Jupyter kernel in {sandbox.root} (tools: {', '.join(SANDBOX_TOOLS)})",
        fg=typer.colors.GREEN,
        err=True,
    )
    try:
        yield sandbox
    finally:
        sandbox.stop()


@app.command()
def server(
    board: Optional[Path] = typer.Argument(
        None,
        exists=True,
        dir_okay=False,
        readable=True,
        resolve_path=True,
        help="A .board file to serve directly.",
    ),
    port: int = typer.Option(DEFAULT_PORT, help="Port to listen on."),
    host: str = typer.Option("127.0.0.1", help="Interface to bind."),
    boards_dir: Optional[Path] = typer.Option(
        None, "--boards-dir", help="Where boards are stored (else $DATALAYER_BOARDS_DIR, else ~/.datalayer/boards)."
    ),
    state_dir: Optional[Path] = typer.Option(
        None,
        "--state-dir",
        help="Where the lock, the backups and the rooms are kept (else $DATALAYER_BOARDS_STATE_DIR, else with the boards).",
    ),
    ui: bool = typer.Option(True, "--ui/--no-ui", help="Serve the built interface at /."),
    open_browser: bool = typer.Option(True, "--open/--no-open", help="Open the interface in a browser."),
    sandbox: bool = typer.Option(True, "--sandbox/--no-sandbox", help="Give the agent a code sandbox: a Jupyter kernel in this folder."),
    reload: bool = typer.Option(False, "--reload", help="Reload on code changes (development)."),
    name: Optional[str] = typer.Option(
        None,
        "--name",
        help="Who you are for the others on a board (else $DATALAYER_BOARDS_USER, else your user name).",
    ),
) -> None:
    """Serve the boards API and interface, optionally opening one board file.

    A board open in two browsers is edited in both at once: whoever can reach
    this server joins. It listens on this machine only unless --host says
    otherwise.

    The agent beside the boards gets a code sandbox, a Jupyter kernel on this
    machine working in the folder the command runs in, and an MCP server at
    /mcp whose tools list, read and write the files of that folder.
    """
    from reactor.host import run_reactor_host

    from .host import checkout_ui_directory, create_app, ui_directory

    if ui and ui_directory() is None:
        typer.secho(
            "The interface has not been built: only the API will be served.\n"
            "In a datalayer_boards checkout, `npm run app:build` (or `make build-app`) "
            f"writes it to {checkout_ui_directory()}: no index.html is there.\n"
            "The wheel carries it built.",
            fg=typer.colors.YELLOW,
            err=True,
        )
        ui = False

    specification: dict[str, Any] | None = None
    if board is not None:
        try:
            specification = _load_board(board)
        except ValueError as error:
            raise typer.BadParameter(str(error), param_hint="BOARD") from error

    # A directly served file is copied to an ephemeral store unless the caller
    # explicitly chose a persistent one. This keeps `server plan.board` from
    # quietly modifying ~/.datalayer/boards.
    temporary: tempfile.TemporaryDirectory[str] | None = None
    selected_dir = boards_dir
    if specification is not None and selected_dir is None:
        temporary = tempfile.TemporaryDirectory(prefix="datalayer-boards-")
        selected_dir = Path(temporary.name)

    old_directory = os.environ.get("DATALAYER_BOARDS_DIR")
    # Every store of this command keeps its state in the one place: the environment names it.
    old_state = os.environ.get(STATE_DIR_VARIABLE)
    if state_dir is not None:
        os.environ[STATE_DIR_VARIABLE] = str(state_dir)
    try:
        slug = ""
        if specification is not None:
            assert selected_dir is not None and board is not None
            slug = _file_slug(board)
            BoardStore(selected_dir).put("local", slug, specification)
        path = f"boards/local/{slug}" if specification is not None else ""
        url = f"http://{host}:{port}/{path}"

        def run(code_sandbox: Any) -> None:
            application = create_app(
                with_ui=ui,
                boards_dir=selected_dir,
                sandbox=code_sandbox,
                files_root=code_sandbox.root if code_sandbox is not None else Path.cwd(),
                user_name=name,
                origin=f"http://{host}:{port}",
            )
            from reactor_mcp_server import local_mcp_line

            typer.secho(local_mcp_line(application.state.mcp_host, f"http://{host}:{port}"), fg=typer.colors.GREEN, err=True)
            typer.secho(f"Datalayer Boards on {url}", fg=typer.colors.GREEN, err=True)
            if open_browser and ui:
                # Best effort: a headless machine simply has no browser to open.
                try:
                    webbrowser.open(url)
                except Exception:  # noqa: BLE001
                    pass
            run_reactor_host(application, host=host, port=port, reload=reload)

        if sandbox:
            # Before the host listens: a sandbox that cannot start ends the command.
            with _serving_sandbox(host) as code_sandbox:
                run(code_sandbox)
        else:
            run(None)
    finally:
        if old_directory is None:
            os.environ.pop("DATALAYER_BOARDS_DIR", None)
        else:
            os.environ["DATALAYER_BOARDS_DIR"] = old_directory
        if old_state is None:
            os.environ.pop(STATE_DIR_VARIABLE, None)
        else:
            os.environ[STATE_DIR_VARIABLE] = old_state
        if temporary is not None:
            temporary.cleanup()


@app.command("ls")
def list_boards(
    boards_dir: Optional[Path] = typer.Option(None, "--boards-dir"),
    as_json: bool = typer.Option(False, "--json", help="Machine-readable output."),
) -> None:
    """The boards in the store, one per line."""
    store = _store(boards_dir)
    records = store.list()
    if as_json:
        typer.echo(json.dumps([r.to_dict() for r in records], indent=2))
        return
    if not records:
        typer.echo(f"No boards in {store.directory}. Make one with `datalayer boards new`, or an agent.")
        return
    from rich.console import Console
    from rich.table import Table

    table = Table(box=None, header_style="bold", pad_edge=False)
    table.add_column("Board", style="cyan", no_wrap=True)
    table.add_column("Columns", justify="right")
    table.add_column("Cards", justify="right")
    table.add_column("Title")
    table.add_column("Location", style="dim", overflow="fold")
    for record in records:
        table.add_row(
            record.id,
            str(len(record.spec["columns"])),
            str(len(record.spec["cards"])),
            record.spec["board"]["title"],
            str(store._path(record.id)),
        )
    Console().print(table)


def _title_of(name: str) -> str:
    """`q3-plan` is `Q3 plan`: a board named after its file or slug."""
    words = re.split(r"[-_.\s]+", name.strip())
    said = " ".join(word for word in words if word)
    return (said[:1].upper() + said[1:]) or "Untitled board"


@app.command()
def new(
    board: str = typer.Argument(
        ..., help="A board file (a name ending in .board), or a board id in the store (`collection/slug` or `slug`)."
    ),
    title: Optional[str] = typer.Option(None, "--title", help="Its title (else made from its name)."),
    description: Optional[str] = typer.Option(None, "--description", help="What the board is for."),
    boards_dir: Optional[Path] = typer.Option(None, "--boards-dir"),
) -> None:
    """Create a board: three columns, no card. A .board file, or a board in the store.

    An existing one is refused.
    """
    if board.endswith(BOARD_SUFFIX):
        path = Path(board)
        if path.exists():
            typer.secho(f"{path} exists already.", fg=typer.colors.RED, err=True)
            raise typer.Exit(code=1)
        path.write_text(dump_board(starter_board(title or _title_of(path.stem), description or "")), encoding="utf-8")
        typer.echo(f"Created {path}. Open it with `datalayer boards server {path}`.")
        return
    if board.endswith((".yaml", ".yml", ".json")):
        typer.secho(
            f"A board file is named {BOARD_SUFFIX}: {Path(board).with_suffix(BOARD_SUFFIX)}.", fg=typer.colors.RED, err=True
        )
        raise typer.Exit(code=1)
    store = _store(boards_dir)
    try:
        collection, slug = split_id(board)
    except InvalidBoardId:
        typer.secho(f"{board} is not a board id: `collection/slug` or `slug`.", fg=typer.colors.RED, err=True)
        raise typer.Exit(code=1) from None
    if store._path(board).exists():
        typer.secho(f"There is a board {board} already.", fg=typer.colors.RED, err=True)
        raise typer.Exit(code=1)
    record = store.put(collection, slug, starter_board(title or _title_of(slug), description or ""))
    typer.echo(f"Created {record.id} in {store._path(record.id)}. Open it with `datalayer boards server`.")


@app.command()
def check(
    board: Path = typer.Argument(..., exists=True, dir_okay=False, readable=True, help="A .board file."),
) -> None:
    """Whether a file is a board; every reason it is not, one a line."""
    from .spec import _BoardLoader, board_issues  # noqa: PLC0415

    import yaml

    try:
        issues = board_issues(yaml.load(board.read_text(encoding="utf-8"), Loader=_BoardLoader))  # noqa: S506
    except yaml.YAMLError as error:
        issues = [f"Not YAML: {getattr(error, 'problem', None) or error}."]
    if not issues:
        spec = load_board(board.read_bytes())
        typer.secho(
            f"{board} is a board: {len(spec['columns'])} column(s), {len(spec['cards'])} card(s).", fg=typer.colors.GREEN
        )
        return
    for issue in issues:
        typer.secho(issue, fg=typer.colors.RED, err=True)
    raise typer.Exit(code=1)


@app.command()
def show(
    board_id: str = typer.Argument(..., help="The board id, `collection/slug` or `slug`."),
    boards_dir: Optional[Path] = typer.Option(None, "--boards-dir"),
    as_json: bool = typer.Option(False, "--json", help="The whole record, as JSON."),
) -> None:
    """One board: its columns and the titles of their cards."""
    try:
        record = _store(boards_dir).get(board_id)
    except (BoardNotFound, InvalidBoardId):
        typer.secho(f"There is no board {board_id}.", fg=typer.colors.RED, err=True)
        raise typer.Exit(code=1) from None
    except InvalidBoard as error:
        typer.secho(f"The file of {board_id} is not a board: {error}", fg=typer.colors.RED, err=True)
        raise typer.Exit(code=1) from None
    if as_json:
        typer.echo(json.dumps(record.to_dict(), indent=2))
        return
    outline = board_outline(record.spec)
    typer.secho(outline["title"], bold=True)
    for column in outline["columns"]:
        typer.echo(f"\n{column['name']} ({len(column['cards'])})")
        for card in column["cards"]:
            tags = f"  [{', '.join(card['tags'])}]" if card.get("tags") else ""
            typer.echo(f"  - {card['title']}{tags}")


@app.command()
def delete(
    board_id: str = typer.Argument(..., help="The board id, `collection/slug` or `slug`."),
    boards_dir: Optional[Path] = typer.Option(None, "--boards-dir"),
    yes: bool = typer.Option(False, "--yes", "-y", help="Do not ask."),
) -> None:
    """Delete a board.

    Irreversible.
    """
    store = _store(boards_dir)
    try:
        there = store._path(board_id).is_file()
    except InvalidBoardId:
        there = False
    if not there:
        typer.secho(f"There is no board {board_id}.", fg=typer.colors.RED, err=True)
        raise typer.Exit(code=1)
    if not yes and not typer.confirm(f"Delete {board_id}?"):
        raise typer.Exit(code=1)
    store.delete(board_id)
    typer.echo(f"Deleted {board_id}.")


#: What `boards about` says: what Boards is, what it does here, where to read more.
ABOUT_LINES: tuple[tuple[str, str], ...] = (
    ("🗂️", "Kanban boards described as data: columns, cards, tags and comments in one YAML file."),
    ("🤝", "Edited together: a board open in two places is one board, a card moved is moved for everybody."),
    ("🤖", "An agent beside the board: it reads it, adds cards, moves them and comments, by the columns' names."),
    ("🧩", "A Reactor plugin: the same boards open in any Reactor shell, Datalayer's included."),
)
#: The commands `boards about` points at first.
ABOUT_COMMANDS: tuple[tuple[str, str], ...] = (
    ("datalayer boards server [BOARD]", "the boards in your browser"),
    ("datalayer boards new BOARD", "a new board: three columns"),
    ("datalayer boards ls", "the boards of the store"),
    ("datalayer boards check BOARD", "whether a file is a board"),
)
ABOUT_LINK = "https://github.com/datalayer/boards"


@app.command()
def about() -> None:
    """What Boards is, and its version."""
    from rich.console import Console
    from rich.padding import Padding
    from rich.table import Table

    console = Console()
    points = Table.grid(padding=(0, 2))
    points.add_column(no_wrap=True)
    points.add_column()
    for emoji, line in ABOUT_LINES:
        points.add_row(emoji, line)
    starts = Table.grid(padding=(0, 2))
    starts.add_column(style="green", no_wrap=True)
    starts.add_column(style="dim")
    for command, what in ABOUT_COMMANDS:
        starts.add_row(command, what)
    console.print()
    console.print(f"[bold]🗂️ Datalayer Boards[/bold] [dim]{__version__}[/dim]", highlight=False)
    console.print()
    console.print(Padding(points, (0, 0, 0, 2)))
    console.print()
    console.print("  [bold]Start with[/bold]")
    console.print(Padding(starts, (0, 0, 0, 4)))
    console.print()
    console.print(f"  📖 [link={ABOUT_LINK}]{ABOUT_LINK}[/link]", highlight=False)
    console.print()


# -- The Datalayer CLI plugin --------------------------------------------------

#: The identity of the extension, for the reactor that hosts the CLI.
manifest = PluginManifest(
    name="boards",
    version=__version__,
    description="The `boards` command group: about, new, server, ls, show, check, delete.",
    author="Datalayer",
    tags=["cli", "boards"],
)


class BoardsCliExtension:
    """The plugin: registers the ``boards`` group into the host CLI."""

    def provide_cli(self, cli: "typer.Typer") -> None:
        cli.add_typer(app, name="boards")


def plugin() -> tuple[PluginManifest, BoardsCliExtension]:
    """What the ``datalayer.cli`` entry point resolves to."""
    return manifest, BoardsCliExtension()


def main() -> None:
    """The ``boards`` console script: the same group, on its own."""
    app()
