"""Deploy AstroLens to Vercel, without the Vercel command-line tool.

Two kinds of build:
- Browser version (default): the photo classifier, typed commands and chat search run in the visitor's
  browser; only the chat's answer needs a server, the function frontend/api/chat.mjs, which holds the
  Groq key. Needs the browser models (python ml/scripts/export_browser_models.py).
- Server version (--api URL): the page calls a running AstroLens server at URL for everything.

Steps:
1. Browser version only: stores GROQ_API_KEY (and GROQ_MODEL, if set) from .env as "sensitive"
   environment variables of the Vercel project. Vercel keeps them write-only: nobody can read them back,
   and they never reach the page.
2. Builds the page (npm run build), with VITE_API_URL set for the server version and unset otherwise.
3. Uploads every file of frontend/dist through Vercel's REST API (each file once, identified by its
   SHA-1), plus frontend/vercel.json and, for the browser version, api/chat.mjs and api/_chat_data.json.
4. Creates a production deployment of the project "astrolens" and waits until it is ready.

Reads VERCEL_TOKEN and GROQ_API_KEY from .env (never printed). Uses only Python's built-in urllib. A
token scoped to a team (e.g. "<name>'s projects", the Hobby team) needs that team's id on every
request; it is looked up automatically (GET /v2/teams) unless VERCEL_TEAM_ID is set in .env.

Usage (from the project root):
    python deploy/push_vercel.py                     # browser version
    python deploy/push_vercel.py --api https://...   # server version
"""

import argparse
import hashlib
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
DIST = FRONTEND / "dist"
API = "https://api.vercel.com"
PROJECT = "astrolens"


TEAM_ID = ""  # filled in main(); added to every request as ?teamId=


def call(method: str, path: str, token: str, body: bytes | None = None, headers: dict | None = None,
         missing_ok: bool = False) -> dict | None:
    """One Vercel API request. Exits on an HTTP error, except 404 with missing_ok (returns None)."""
    if TEAM_ID and "/v2/teams" not in path:
        path += ("&" if "?" in path else "?") + f"teamId={TEAM_ID}"
    req = urllib.request.Request(f"{API}{path}", data=body, method=method,
                                 headers={"Authorization": f"Bearer {token}", **(headers or {})})
    for attempt in range(1, 5):  # a dropped connection is retried; an HTTP error answer is not
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                return json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as err:
            if missing_ok and err.code == 404:
                return None
            detail = err.read().decode("utf-8", "replace")[:500]
            sys.exit(f"Vercel API {method} {path} failed: HTTP {err.code} {detail}")
        except (urllib.error.URLError, ConnectionError, TimeoutError) as err:
            if attempt == 4:
                sys.exit(f"Vercel API {method} {path}: connection failed 4 times ({err})")
            print(f"  connection dropped ({err}); retry {attempt}/3 in {5 * attempt} s", flush=True)
            time.sleep(5 * attempt)
    raise RuntimeError("unreachable")


FUNCTION_FILES = ["api/chat.mjs", "api/_chat_data.json"]
BROWSER_MODELS = ["models/classifier.onnx", "models/faces.onnx", "models/minilm/model.onnx", "models/aliases.bin",
                  "models/chunks.bin"]


def set_secret_env(token: str) -> None:
    """Store the Groq settings from .env as sensitive production variables of the project (created if new)."""
    if call("GET", f"/v9/projects/{PROJECT}", token, missing_ok=True) is None:
        call("POST", "/v11/projects", token, json.dumps({"name": PROJECT, "framework": None}).encode(),
             {"Content-Type": "application/json"})
        print(f"Created the Vercel project {PROJECT}")
    names = ["GROQ_API_KEY", "GROQ_MODEL"]
    for name in names:
        value = os.getenv(name, "").strip()
        if not value:
            if name == "GROQ_API_KEY":
                sys.exit("GROQ_API_KEY is empty: the chat needs it (add it to .env).")
            continue
        body = {"key": name, "value": value, "type": "sensitive", "target": ["production"]}
        call("POST", f"/v10/projects/{PROJECT}/env?upsert=true", token, json.dumps(body).encode(),
             {"Content-Type": "application/json"})
        print(f"Set {name} on Vercel (sensitive; value not shown)")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--api", help="server version: the running server's address (default: browser version)")
    args = ap.parse_args()
    browser_version = not args.api
    load_dotenv(ROOT / ".env")
    token = os.getenv("VERCEL_TOKEN", "").strip()
    if not token:
        sys.exit("VERCEL_TOKEN is empty: add a Vercel token to .env (see .env.example).")

    global TEAM_ID
    TEAM_ID = os.getenv("VERCEL_TEAM_ID", "").strip()
    if not TEAM_ID:
        teams = call("GET", "/v2/teams", token).get("teams", [])
        if len(teams) == 1:
            TEAM_ID = teams[0]["id"]
            print(f"Vercel team: {teams[0].get('name') or teams[0].get('slug')}")
        elif len(teams) > 1:
            sys.exit("The token can reach several Vercel teams; set VERCEL_TEAM_ID in .env to choose one: "
                     + ", ".join(f"{t.get('slug')}={t['id']}" for t in teams))

    if browser_version:
        missing = [f for f in FUNCTION_FILES if not (FRONTEND / f).exists()]
        missing += [f for f in BROWSER_MODELS if not (FRONTEND / "public" / f).exists()]
        if missing:
            sys.exit(f"Missing {', '.join(missing)}: run python ml/scripts/export_browser_models.py first.")
        set_secret_env(token)

    build_env = {k: v for k, v in os.environ.items() if k != "VITE_API_URL"}
    if browser_version:
        print("Building the browser version (no server address)")
    else:
        build_env["VITE_API_URL"] = args.api.rstrip("/")
        print(f"Building the page with VITE_API_URL={build_env['VITE_API_URL']}")
    npm = "npm.cmd" if os.name == "nt" else "npm"
    subprocess.run([npm, "run", "build"], cwd=FRONTEND, check=True, env=build_env)

    files = [(p, p.relative_to(DIST).as_posix()) for p in sorted(DIST.rglob("*")) if p.is_file()]
    files.append((FRONTEND / "vercel.json", "vercel.json"))
    if browser_version:
        files += [(FRONTEND / f, f) for f in FUNCTION_FILES]
    listing = []
    for path, rel in files:
        data = path.read_bytes()
        sha = hashlib.sha1(data).hexdigest()
        call("POST", "/v2/files", token, data, {"Content-Type": "application/octet-stream",
                                                "x-vercel-digest": sha, "Content-Length": str(len(data))})
        listing.append({"file": rel, "sha": sha, "size": len(data)})
    print(f"Uploaded {len(listing)} files ({sum(f['size'] for f in listing) / 1e6:.1f} MB)")

    body = {"name": PROJECT, "files": listing, "target": "production",
            "projectSettings": {"framework": None, "buildCommand": None, "installCommand": None,
                                "outputDirectory": None}}
    dep = call("POST", "/v13/deployments?skipAutoDetectionConfirmation=1", token,
               json.dumps(body).encode(), {"Content-Type": "application/json"})
    for _ in range(60):
        dep = call("GET", f"/v13/deployments/{dep['id']}", token)
        if dep.get("readyState") in ("READY", "ERROR", "CANCELED"):
            break
        time.sleep(5)
    print(f"State: {dep.get('readyState')}")
    aliases = dep.get("alias") or []
    print("Page:", ", ".join(f"https://{a}" for a in aliases) or f"https://{dep.get('url')}")
    if dep.get("readyState") != "READY":
        sys.exit(1)


if __name__ == "__main__":
    main()
