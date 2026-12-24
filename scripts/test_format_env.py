import contextlib
import io
import tempfile
import unittest
from pathlib import Path

from format_env import EXTRA_HEADER, REPO_ROOT, EnvFormatError, format_env, main

TEMPLATE = """\
ENV=prod
PORT=8091

# Database
DATABASE_URL=postgres://user:password@localhost/db

# Optional
# LOG_LEVEL=info
API_KEY=
"""


class FormatEnvTest(unittest.TestCase):
    def format(self, target, template=TEMPLATE):
        result = format_env(template, target)
        again = format_env(template, result.text)
        self.assertEqual(again.text, result.text, "a second run must change nothing")
        return result

    def test_layout_from_template_values_from_target(self):
        result = self.format("API_KEY=a=b#c\n# old note\nDATABASE_URL='x y'\nPORT = 1\nENV=\n")
        self.assertEqual(
            result.text,
            "ENV=\nPORT=1\n\n# Database\nDATABASE_URL='x y'\n\n# Optional\n# LOG_LEVEL=info\nAPI_KEY=a=b#c\n",
        )
        self.assertEqual(result.dropped_comment_lines, [2])

    def test_missing_keys_use_template_value(self):
        result = self.format("ENV=dev\nAPI_KEY=k\n")
        self.assertEqual(result.added, ["PORT", "DATABASE_URL"])
        self.assertIn("PORT=8091\n", result.text)

    def test_extra_keys_and_commented_values_are_kept_at_the_end(self):
        target = TEMPLATE + "\n# why FOO\nFOO=1\n# PORT=9999\n"
        result = self.format(target)
        self.assertEqual(result.text, f"{TEMPLATE}\n{EXTRA_HEADER}\n# why FOO\nFOO=1\n# PORT=9999\n")
        self.assertEqual(result.extra, ["FOO"])

    def test_optional_key_takes_its_commented_slot(self):
        result = self.format(TEMPLATE + "LOG_LEVEL=debug\n")
        self.assertEqual(result.text, TEMPLATE.replace("# LOG_LEVEL=info", "LOG_LEVEL=debug"))

    def test_multiline_quoted_value(self):
        key = '"-----BEGIN-----\n# not a comment\nENV=not-a-key\n-----END-----"'
        result = self.format(f"API_KEY={key}\nENV=dev\n")
        self.assertTrue(result.text.startswith("ENV=dev\n"))
        self.assertTrue(result.text.endswith(f"API_KEY={key}\n"))

    def test_inline_comments(self):
        template = "A=1 # from template\nB=2\n"
        result = self.format("A=x # mine\nB=se #cret\n", template)
        self.assertEqual(result.text, "A=x # from template\nB=se #cret\n")

    def test_refuses_ambiguous_input(self):
        for target in ("ENV=a\nENV=b\n", "ENV=a\nstray text\n"):
            with self.subTest(target), self.assertRaises(EnvFormatError):
                format_env(TEMPLATE, target)

    def test_repo_template_formats_to_itself(self):
        text = (REPO_ROOT / ".env.example").read_text(encoding="utf-8")
        self.assertEqual(self.format(text, text).text, text)


class CliTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.target = self.dir / "staging.env"
        self.template = self.dir / "layout.txt"
        self.template.write_bytes(b"A=1\n\nB=2\n")

    def run_cli(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = main(["--target", str(self.target), *args])
        return code, out.getvalue()

    def test_check_writes_nothing_and_prints_no_values(self):
        self.target.write_bytes(b"B=hunter2\nA=x\n")
        code, output = self.run_cli("--template", str(self.template), "--check")
        self.assertEqual(code, 1)
        self.assertNotIn("hunter2", output)
        self.assertEqual(self.target.read_bytes(), b"B=hunter2\nA=x\n")

    def test_writes_custom_paths_and_keeps_crlf(self):
        self.target.write_bytes(b"B=y\r\nA=x\r\n")
        self.assertEqual(self.run_cli("--template", str(self.template))[0], 0)
        self.assertEqual(self.target.read_bytes(), b"A=x\r\n\r\nB=y\r\n")
        self.assertEqual(self.run_cli("--template", str(self.template), "--check")[0], 0)
        self.assertEqual([p.name for p in self.dir.glob("*.tmp")], [])

    def test_finds_template_next_to_target(self):
        self.target.write_bytes(b"B=y\nA=x\n")
        self.assertEqual(self.run_cli()[0], 2)
        self.template.rename(self.dir / "example.env")
        self.assertEqual(self.run_cli()[0], 0)
        self.assertEqual(self.target.read_bytes(), b"A=x\n\nB=y\n")


if __name__ == "__main__":
    unittest.main()
