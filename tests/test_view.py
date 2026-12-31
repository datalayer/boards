# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""The page of a board (`ui://datalayer-boards/view.html`): served, named by
`board_show`, one document that fetches nothing; and, where the drawing is
built, a board drawn by it in a browser's DOM (jsdom, under Node) with the
conversation's host played by the test."""

import json
import re
import shutil
import subprocess
from html import unescape
from pathlib import Path

import pytest
from loro_sync import MemoryStore, RoomServer
from loro_sync.mcp import Caller, DirectLocator, Rooms
from loro_sync.rooms import serve_websockets
from reactor_mcp_server import build_host
from reactor_mcp_server.extensions import apps
from reactor_mcp_server.extensions.apps import APP_MIME_TYPE

from datalayer_boards.toolset import SHOWN_CARDS, SHOWN_EXCERPT, BoardsExtension

from .conftest import VIEW_BUILT, VIEW_REQUIRED

ROOT = Path(__file__).parent.parent
URI = "ui://datalayer-boards/view.html"
ROOM = "launch"

HOSTILE = '<img src=x onerror="parent.postMessage(1,\'*\')">'
LONG = "Step. " * 100

BOARD = {
    "board": {"title": "Launch", "description": "What ships."},
    "columns": [{"id": "todo", "name": "To do"}, {"id": "doing", "name": "In progress"}, {"id": "done", "name": "Done"}],
    "cards": [
        {"id": "name", "column": "todo", "title": "Pick a name", "tags": ["brand"], "assignees": ["Ada"]},
        {
            "id": "guide",
            "column": "todo",
            "title": HOSTILE,
            "description": f"[press](javascript:alert(1)) {HOSTILE}",
            "comments": [{"id": "c1", "author": "Ada", "at": "2026-01-05T10:00:00Z", "text": HOSTILE}],
        },
        {"id": "plan", "column": "todo", "title": "Plan", "description": LONG},
        {"id": "rooms", "column": "doing", "title": "Sync rooms"},
    ],
}


@pytest.fixture
async def server():
    rooms_server = RoomServer(MemoryStore(), autosave_delay=0.05, idle_timeout=0.5)
    listener = await serve_websockets(rooms_server, "localhost", 0)

    async def caller() -> Caller:
        return Caller(credential="editor", user_id="agent:ada", name="Ada's agent")

    async def seed(kind, room_id, who):
        return BOARD

    url = f"ws://localhost:{listener.sockets[0].getsockname()[1]}"
    rooms = Rooms(locator=DirectLocator(url), caller=caller, seed=seed, open_timeout=3.0)
    host = build_host([BoardsExtension(rooms), apps.extension()], name="view-test")
    yield host.build().server
    await rooms.sessions.close()
    listener.close()
    await rooms_server.shutdown()
    await listener.wait_closed()


async def page_of(server) -> str:
    [content] = list(await server.read_resource(URI))
    assert content.mime_type == APP_MIME_TYPE
    return content.content


def scripts_of(html: str) -> list[str]:
    return re.findall(r"<script>(.*?)</script>", html, flags=re.S)


async def test_the_page_is_served_and_board_show_names_it(server):
    tools = {tool.name: tool for tool in await server.list_tools()}
    assert tools["board_show"].meta == {"ui": {"resourceUri": URI}}
    assert tools["board_show"].annotations.read_only_hint is True
    # No other tool of the board draws a page: a read by the agent shows nothing.
    assert [name for name, tool in tools.items() if tool.meta] == ["board_show"]
    [resource] = [each for each in await server.list_resources() if str(each.uri) == URI]
    assert resource.mime_type == APP_MIME_TYPE
    # No origin to reach, no permission asked.
    assert resource.meta == {"ui": {"prefersBorder": True}}
    html = await page_of(server)
    assert html.startswith("<!doctype html>") and '"board_show"' in scripts_of(html)[1]


async def test_the_page_is_one_document_that_fetches_nothing(server):
    html = unescape(await page_of(server))
    assert len(scripts_of(html)) == 2
    assert not re.search(r"<(script|link|iframe|object|embed)[^>]+(src|href|data)\s*=", html, flags=re.I)
    assert "default-src 'none'" in html and "connect-src 'none'" in html and "unsafe-eval" not in html


async def test_board_show_answers_a_sentence_and_the_columns_with_their_cards(server):
    result = await server.call_tool("board_show", {"room_id": ROOM})
    assert not result.is_error
    assert [part.text for part in result.content] == ["The board 'Launch' is shown to the person: 3 columns, 4 cards."]
    shown = result.structured_content
    assert (shown["title"], shown["description"], shown["total"]) == ("Launch", "What ships.", 4)
    assert [(column["name"], column["total"], [card["id"] for card in column["cards"]]) for column in shown["columns"]] == [
        ("To do", 3, ["name", "guide", "plan"]),
        ("In progress", 1, ["rooms"]),
        ("Done", 0, []),
    ]
    first, second, third = shown["columns"][0]["cards"]
    assert first == {"id": "name", "title": "Pick a name", "tags": ["brand"], "assignees": ["Ada"]}
    # A comment is counted on the board, and said with the card open.
    assert second["comments"] == 1 and "more" not in second
    assert third["excerpt"] == LONG[:SHOWN_EXCERPT] and third["more"] is True
    assert "card" not in shown and shown["query"] == {"room_id": ROOM, "max_cards": SHOWN_CARDS}


async def test_board_show_bounds_a_column_and_opens_a_card(server):
    shown = (await server.call_tool("board_show", {"room_id": ROOM, "max_cards": 1})).structured_content
    assert [(column["total"], len(column["cards"])) for column in shown["columns"]] == [(3, 1), (1, 1), (0, 0)]
    result = await server.call_tool("board_show", {"room_id": ROOM, "card": "plan"})
    assert [part.text for part in result.content] == ["The card 'Plan' of the board 'Launch' is shown to the person."]
    opened = result.structured_content
    assert opened["card"]["description"] == LONG and (opened["card"]["column"], opened["card"]["position"]) == ("To do", 3)
    assert opened["query"] == {"room_id": ROOM, "max_cards": SHOWN_CARDS, "card": "plan"}


# -- the built drawing

built = pytest.mark.skipif(
    not VIEW_BUILT and not VIEW_REQUIRED, reason="datalayer_boards/view/ is not built (npm run build:view)"
)

BROWSER = r"""
const { createRequire } = require("module");
const { JSDOM } = createRequire(process.argv[1] + "/")("jsdom");
const [html, shown, opened] = JSON.parse(require("fs").readFileSync(0, "utf8"));
const sent = [];
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, beforeParse(window) {
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.parent.postMessage = (message) => sent.push(message);
} });
const { window } = dom;
const deliver = (data) => window.dispatchEvent(new window.MessageEvent("message", { data, source: window.parent }));
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const view = () => window.document.getElementById("dla-view");
const calls = () => sent.filter((message) => message.method === "tools/call");
(async () => {
  await settle();
  const first = sent.shift();
  deliver({ jsonrpc: "2.0", id: first.id, result: { protocolVersion: first.params.protocolVersion,
    hostCapabilities: { serverTools: {}, openLinks: {} }, hostContext: { theme: "light" } } });
  await settle();
  deliver({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { content: [], structuredContent: shown } });
  await settle();
  const out = { first: first.method, note: window.document.getElementById("dla-note").textContent };
  out.columns = [...view().querySelectorAll(".dla-board-column")].map((column) => [
    column.querySelector("h2").textContent,
    [...column.querySelectorAll(".dla-board-title")].map((title) => title.textContent),
  ]);
  out.labels = [...view().querySelectorAll(".dla-board-tag, .dla-board-person")].map((label) => label.textContent);
  out.board = view().textContent;
  const unsafe = "script, iframe, object, embed, img, a, [onerror], [onclick]";
  out.elements = view().querySelectorAll(unsafe).length;
  // A card pressed is one call of the tool; its answer is drawn in place.
  [...view().querySelectorAll("button.dla-board-card")][1].click();
  await settle();
  const asked = calls()[0];
  deliver({ jsonrpc: "2.0", id: asked.id, result: { content: [], structuredContent: opened } });
  await settle();
  out.open = view().textContent;
  out.elements += view().querySelectorAll(unsafe).length;
  [...view().querySelectorAll("button")].find((button) => button.textContent === "Back to the board").click();
  await settle();
  out.asked = calls().map((message) => message.params);
  // Nothing of the board ran: the only messages are the page's own.
  out.ran = sent.filter((message) => !message || message.jsonrpc !== "2.0");
  console.log(JSON.stringify(out));
  window.close();
})();
"""


@built
@pytest.mark.skipif(shutil.which("node") is None, reason="Node runs the page")
async def test_the_built_page_draws_the_board_and_runs_nothing_of_it(server):
    if not (ROOT / "node_modules" / "jsdom").exists() and not VIEW_REQUIRED:
        pytest.skip("jsdom is not installed beside the package (npm install)")
    html = await page_of(server)
    shown = (await server.call_tool("board_show", {"room_id": ROOM})).structured_content
    opened = (await server.call_tool("board_show", {"room_id": ROOM, "card": "guide"})).structured_content
    ran = subprocess.run(
        ["node", "-e", BROWSER, str(ROOT)], input=json.dumps([html, shown, opened]), capture_output=True, text=True, timeout=120
    )
    assert ran.returncode == 0, ran.stderr[-2000:]
    out = json.loads(ran.stdout.strip().splitlines()[-1])
    assert out["first"] == "ui/initialize" and out["note"] == ""
    assert out["columns"] == [["To do", ["Pick a name", HOSTILE, "Plan"]], ["In progress", ["Sync rooms"]], ["Done", []]]
    assert out["labels"] == ["brand", "Ada"] and "What ships." in out["board"] and "1 comment" in out["board"]
    # The card open: its description as it was typed, its comment under its author.
    assert "javascript:alert(1)" in out["open"] and "Ada, " in out["open"] and out["open"].count(HOSTILE) == 3
    # A text of the board is letters: no element and no link came of it, and nothing ran.
    assert out["elements"] == 0 and out["ran"] == []
    assert out["asked"] == [
        {"name": "board_show", "arguments": {"room_id": ROOM, "max_cards": SHOWN_CARDS, "card": "guide"}},
        {"name": "board_show", "arguments": {"room_id": ROOM, "max_cards": SHOWN_CARDS}},
    ]


@built
def test_the_built_drawing_is_what_the_page_allows():
    script = (ROOT / "datalayer_boards" / "view" / "view.js").read_text(encoding="utf-8")
    style = (ROOT / "datalayer_boards" / "view" / "view.css").read_text(encoding="utf-8")
    assert "datalayerView" in script
    # Nothing evaluated, nothing written as markup, nothing fetched.
    assert not re.search(r"\beval\(|new Function\(|innerHTML|insertAdjacentHTML|document\.write", script)
    assert "</script" not in script.lower() and "</style" not in style.lower()
    assert not re.search(r"@import|url\(", style, flags=re.I)
    # Elements and text, no framework: the drawing is small.
    assert len(script) < 30_000
