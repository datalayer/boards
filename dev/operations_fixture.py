# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""Write `fixtures/operations.json` again: what each operation below does to the launch board,
as `datalayer_boards.ops` does it. Both packages' tests then hold to it.

    python dev/operations_fixture.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

CALLS: list[tuple[str, dict]] = [
    ("create_card", {"column": "in progress", "title": " Ship ", "tags": ["a", "a", " b "]}),
    ("create_card", {"column": "Backlog", "title": "First", "position": "top"}),
    ("create_card", {"column": "backlog", "title": "Second", "position": 2}),
    ("create_card", {"column": "Shipped", "title": "X"}),
    ("create_card", {"column": "Done", "title": "  "}),
    ("create_card", {"column": "Done", "title": "X", "position": 9}),
    ("create_card", {"column": "Done", "title": "X", "position": "middle"}),
    ("create_card", {"column": "Done", "title": "X", "tags": "urgent"}),
    ("create_card", {"column": None, "title": "X"}),
    ("update_card", {"card": "card-video", "title": "Film the demo"}),
    ("update_card", {"card": "Record the demo video", "description": "Two minutes."}),
    ("update_card", {"card": "card-video"}),
    ("update_card", {"card": "card-nope", "title": "X"}),
    ("update_card", {"card": None, "title": "X"}),
    ("update_card", {"card": "card-video", "description": 3}),
    ("set_tags", {"card": "card-video", "tags": ["video"]}),
    ("set_tags", {"card": "card-video"}),
    ("set_tags", {"card": "card-video", "tags": [""]}),
    ("delete_card", {"card": "card-video"}),
    ("delete_card", {"card": "nothing like it"}),
    ("move_card", {"card": "card-pricing", "column": "Done"}),
    ("move_card", {"card": "card-pricing", "column": "done", "position": "top"}),
    ("move_card", {"card": "card-pricing", "column": "Backlog", "position": "bottom"}),
    ("move_card", {"card": "card-pricing", "column": "Later"}),
    ("move_card", {"card": "card-pricing", "column": "Done", "position": 0}),
    ("move_card_right", {"card": "card-pricing"}),
    ("move_card_right", {"card": "card-name"}),
    ("move_card_left", {"card": "card-sync"}),
    ("move_card_left", {"card": "card-pricing"}),
    ("reorder_card", {"card": "card-video", "position": "top"}),
    ("reorder_card", {"card": "card-pricing", "position": "bottom"}),
    ("reorder_card", {"card": "card-video"}),
    ("reorder_card", {"card": "card-video", "position": 12}),
    ("add_comment", {"card": "card-video", "text": "Looks good.", "author": "Ada"}),
    ("add_comment", {"card": "card-video", "text": "", "author": "Ada"}),
    ("add_comment", {"card": "card-video", "text": "Fine.", "author": ""}),
    ("add_column", {"name": "Blocked"}),
    ("add_column", {"name": "Blocked", "position": 1}),
    ("add_column", {"name": "done"}),
    ("add_column", {"name": "Blocked", "position": 7}),
    ("rename_column", {"column": "In progress", "name": "Doing"}),
    ("rename_column", {"column": "In progress", "name": "Done"}),
    ("rename_column", {"column": "Nope", "name": "Doing"}),
    ("move_column", {"column": "Done", "position": "left"}),
    ("move_column", {"column": "Backlog", "position": "last"}),
    ("move_column", {"column": "Review", "position": 1}),
    ("move_column", {"column": "Done", "position": "right"}),
    ("move_column", {"column": "Backlog", "position": "left"}),
    ("move_column", {"column": "Done"}),
    ("delete_column", {"column": "Backlog", "move_cards_to": "Done"}),
    ("delete_column", {"column": "Backlog", "delete_cards": True}),
    ("delete_column", {"column": "Backlog"}),
    ("delete_column", {"column": "Backlog", "move_cards_to": "Backlog"}),
    ("delete_column", {"column": "Backlog", "move_cards_to": "Nowhere"}),
    ("update_board", {"title": "Launch, again"}),
    ("update_board", {}),
    ("update_board", {"title": ""}),
]

if __name__ == "__main__":
    target = ROOT / "fixtures" / "operations.json"
    if not target.exists():
        target.write_text("[]\n", encoding="utf-8")
    from tests.test_operations_fixture import outcome

    cases = [{"op": op, "args": args, **outcome(op, args)} for op, args in CALLS]
    target.write_text(json.dumps(cases, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(cases)} operations, {sum('refused' in case for case in cases)} refused")
