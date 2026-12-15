#!/usr/bin/env python3
"""Run all dashboard tests.

    python dashboard/tests/run_tests.py

1. Python data tests (tests/test_data.py, unittest).
2. JavaScript model tests (tests/model_tests.js) executed with Node when
   available, otherwise with macOS JavaScriptCore (jsc). The data file and
   model.js are bundled ahead of the tests into a temporary script.
Exit code 0 only if both suites pass.
"""

import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
SITE = HERE.parent / "site"
JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"


def run_python():
    suite = unittest.defaultTestLoader.discover(str(HERE), pattern="test_*.py")
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    return result.wasSuccessful()


def js_engine():
    node = shutil.which("node")
    if node:
        return [node]
    if Path(JSC).exists():
        return [JSC]
    return None


def run_js():
    engine = js_engine()
    if engine is None:
        print("No JavaScript engine found (node or jsc): JS tests NOT run")
        return False
    bundle = "".join([
        "var DATA = ", (SITE / "data" / "dashboard-data.json").read_text(), ";\n",
        (SITE / "assets" / "js" / "model.js").read_text(), "\n",
        (HERE / "model_tests.js").read_text(), "\n",
    ])
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "bundle.js"
        path.write_text(bundle)
        proc = subprocess.run(engine + [str(path)], capture_output=True, text=True)
    output = (proc.stdout + proc.stderr).strip()
    print(f"JavaScript engine: {Path(engine[0]).name}")
    print(output)
    return proc.returncode == 0 and output.splitlines()[-1:] == ["JS_TESTS_OK"]


def main():
    py_ok = run_python()
    print()
    js_ok = run_js()
    print()
    print(f"Python data tests: {'PASS' if py_ok else 'FAIL'}")
    print(f"JavaScript model tests: {'PASS' if js_ok else 'FAIL'}")
    sys.exit(0 if py_ok and js_ok else 1)


if __name__ == "__main__":
    main()
