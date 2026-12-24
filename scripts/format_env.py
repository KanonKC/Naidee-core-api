#!/usr/bin/env python3
"""Rewrite an env file so its layout matches a template, keeping its values.

Blank lines, comments and key order come from the template (.env.example).
Values come from the target (.env). Needs only the standard library.

    python scripts/format_env.py                            # .env from .env.example
    python scripts/format_env.py --check                    # report only, write nothing
    python scripts/format_env.py --target .env.staging
    python scripts/format_env.py --target a/.env --template a/example.env

Output names keys and line numbers only, never values.
"""

import argparse
import os
import re
import shutil
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
EXTRA_HEADER = "# --- Extra keys (not in the template) ---"

ASSIGNMENT = re.compile(r"(?P<prefix>[ \t]*(?:export[ \t]+)?(?P<key>[\w.-]+)[ \t]*=)(?P<rest>.*)")
COMMENTED_ASSIGNMENT = re.compile(
    r"[ \t]*#[ \t]*(?P<prefix>(?:export[ \t]+)?(?P<key>[A-Za-z_][\w.-]*)=)(?P<rest>.*)"
)
# A quoted value may span lines, as dotenv and docker compose allow.
QUOTED = re.compile(
    r"""[ \t]*(?P<value>"(?:\\.|[^"\\])*"|'[^']*'|`[^`]*`)(?P<comment>[ \t]*(?:\#[^\n]*)?)(?=\n|\Z)""",
    re.DOTALL,
)
UNQUOTED = re.compile(r"(?P<value>.*?)(?P<comment>[ \t]+#.*)?")


class EnvFormatError(Exception):
    """The file can't be formatted without risking a value."""


@dataclass
class Item:
    kind: str  # "blank", "comment" or "assign"
    line: int
    text: str
    key: str = ""
    prefix: str = ""
    value: str = ""
    comment: str = ""


@dataclass
class Result:
    text: str
    added: list = field(default_factory=list)
    extra: list = field(default_factory=list)
    dropped_comment_lines: list = field(default_factory=list)


def parse(text, name):
    items = []
    pos, line = 0, 1
    while pos < len(text):
        end = text.find("\n", pos)
        end = len(text) if end == -1 else end
        raw = text[pos:end]
        match = ASSIGNMENT.fullmatch(raw)
        if not raw.strip():
            items.append(Item("blank", line, raw))
        elif raw.lstrip().startswith("#"):
            items.append(Item("comment", line, raw))
        elif match:
            quoted = QUOTED.match(text, pos + match.end("prefix"))
            if quoted:
                end = quoted.end()
                value, comment = quoted["value"], quoted["comment"]
            else:
                unquoted = UNQUOTED.fullmatch(match["rest"])
                value, comment = unquoted["value"].strip(), unquoted["comment"] or ""
            items.append(
                Item("assign", line, text[pos:end], match["key"], match["prefix"], value, comment.rstrip())
            )
        else:
            raise EnvFormatError(f"{name}:{line}: not a comment or KEY=value line, fix it first")
        line += text.count("\n", pos, end) + 1
        pos = end + 1
    return items


def values_by_key(items, name):
    found = {}
    for item in items:
        if item.kind != "assign":
            continue
        previous = found.get(item.key)
        if previous and previous.value != item.value:
            raise EnvFormatError(
                f"{name}: {item.key} has different values on lines {previous.line} and {item.line}, "
                "remove one first"
            )
        found[item.key] = item
    return found


def fill(prefix, template_comment, current):
    # Keep the target's inline comment when the template has none: in an
    # unquoted value, " #..." may be part of a secret someone forgot to quote.
    return prefix + current.value + (template_comment or current.comment)


def format_env(template_text, target_text, template_name="template", target_name="target"):
    template = parse(template_text, template_name)
    target = parse(target_text, target_name)
    current = values_by_key(target, target_name)
    template_keys = {item.key for item in template if item.kind == "assign"}
    template_comments = {item.text.strip() for item in template if item.kind == "comment"}
    result = Result("")

    placed = set()
    lines = []
    for item in template:
        if item.kind == "assign":
            if item.key in current:
                lines.append(fill(item.prefix, item.comment, current[item.key]))
            else:
                lines.append(item.text)
                result.added.append(item.key)
            placed.add(item.key)
            continue
        # "# KEY=default" in the template is the slot for an optional KEY.
        optional = COMMENTED_ASSIGNMENT.fullmatch(item.text) if item.kind == "comment" else None
        key = optional["key"] if optional else None
        if key in current and key not in template_keys and key not in placed:
            lines.append(fill(optional["prefix"], "", current[key]))
            placed.add(key)
        else:
            lines.append(item.text)

    # What the template doesn't know: extra keys with the comments right above
    # them, and commented-out assignments, since those hold values too.
    extra_lines = []
    pending = []

    def drop_pending():
        result.dropped_comment_lines.extend(item.line for item in pending)
        pending.clear()

    for item in target:
        if item.kind == "comment":
            text = item.text.strip()
            if text in template_comments or text == EXTRA_HEADER:
                drop_pending()
            elif COMMENTED_ASSIGNMENT.fullmatch(item.text):
                extra_lines.extend(p.text for p in pending)
                pending.clear()
                extra_lines.append(item.text)
            else:
                pending.append(item)
        elif item.kind == "assign" and item.key not in placed:
            extra_lines.extend(p.text for p in pending)
            pending.clear()
            extra_lines.append(item.text)
            result.extra.append(item.key)
            placed.add(item.key)
        else:
            drop_pending()
    drop_pending()

    text = "\n".join(lines)
    if extra_lines:
        text = text.rstrip("\n") + "\n\n" + "\n".join([EXTRA_HEADER, *extra_lines]) + "\n"
    elif template_text.endswith("\n"):
        text += "\n"
    result.text = text

    # Last line of defence before anything is written.
    after = values_by_key(parse(text, "result"), "result")
    lost = [key for key, item in current.items() if key not in after or after[key].value != item.value]
    if lost:
        raise EnvFormatError(f"formatting would change {', '.join(lost)}, nothing written")
    return result


def read_text(path):
    """Return the text with \\n line endings, and whether the file uses CRLF."""
    text = path.read_bytes().decode("utf-8-sig")
    crlf = "\r\n" in text and text.count("\r\n") == text.count("\n")
    return text.replace("\r\n", "\n"), crlf


def write_atomic(path, data):
    """Replace the file in one step, so a crash can't leave it half written."""
    path = path.resolve()
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        shutil.copymode(path, tmp)
        os.replace(tmp, path)
    except BaseException:
        os.unlink(tmp)
        raise


def find_template(target):
    names = [target.name + ".example", ".env.example", "example.env"]
    for name in names:
        candidate = target.parent / name
        if candidate.is_file():
            return candidate
    raise EnvFormatError(f"no template next to {target} (tried {', '.join(names)}), pass --template")


def run(args):
    target = args.target
    if not target.is_file():
        raise EnvFormatError(f"{target} does not exist")
    template = args.template or find_template(target)
    if not template.is_file():
        raise EnvFormatError(f"{template} does not exist")
    if template.resolve() == target.resolve():
        raise EnvFormatError("template and target are the same file")

    template_text, _ = read_text(template)
    target_text, crlf = read_text(target)
    result = format_env(template_text, target_text, template.name, target.name)
    data = (result.text.replace("\n", "\r\n") if crlf else result.text).encode("utf-8")

    if result.added:
        print(f"Missing keys, using the template's value: {', '.join(result.added)}")
    if result.extra:
        print(f"Keys not in the template, kept at the end: {', '.join(result.extra)}")
    if result.dropped_comment_lines:
        lines = ", ".join(map(str, result.dropped_comment_lines))
        print(f"Comments not in the template, dropped from line: {lines}")

    if data == target.read_bytes():
        print(f"{target} already matches {template.name}")
        return 0
    if args.check:
        print(f"{target} would be reformatted")
        return 1
    write_atomic(target, data)
    print(f"{target} reformatted to match {template.name}")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Make an env file's layout match a template, keeping its values."
    )
    parser.add_argument(
        "--target", type=Path, default=REPO_ROOT / ".env", help="file to rewrite (default: this repo's .env)"
    )
    parser.add_argument(
        "--template",
        type=Path,
        help="layout to copy (default: <target>.example, .env.example or example.env next to the target)",
    )
    parser.add_argument(
        "--check",
        "--dry-run",
        action="store_true",
        help="report without writing; exits 1 if the file would change",
    )
    try:
        return run(parser.parse_args(argv))
    except (EnvFormatError, OSError, UnicodeDecodeError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
