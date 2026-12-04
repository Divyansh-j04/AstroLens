"""Run a live demo from this laptop: the full site works for anyone while this script runs.

1. Starts the API server (uvicorn) on this laptop, allowing the live page's address (CORS).
2. Opens a free Cloudflare quick tunnel: a temporary public https://<random>.trycloudflare.com address
   that forwards to the server. No Cloudflare account needed; the address changes every run.
3. Rebuilds the Vercel page so it calls that address (push_vercel.py; needs VERCEL_TOKEN in .env).
4. Keeps running until Ctrl+C, then stops the tunnel and the server. After that the page shows its
   "can't reach the server" message for photos, chat and commands; the 3D scene keeps working.

Needs cloudflared (winget install Cloudflare.cloudflared).

Usage (from the project root, with .venv active):
    python deploy/demo_tunnel.py                 # server + tunnel + rebuild the live page
    python deploy/demo_tunnel.py --no-vercel     # server + tunnel only (the address is printed)
"""

import argparse
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PAGE = "https://astrolens-rho.vercel.app"
TUNNEL_URL = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com")


def find_cloudflared() -> str:
    found = shutil.which("cloudflared")
    for path in (found, r"C:\Program Files (x86)\cloudflared\cloudflared.exe", r"C:\Program Files\cloudflared\cloudflared.exe"):
        if path and Path(path).exists():
            return path
    sys.exit("cloudflared is not installed: winget install Cloudflare.cloudflared")


def healthy(url: str) -> bool:
    try:
        with urllib.request.urlopen(f"{url}/health", timeout=5) as r:
            return r.status == 200
    except OSError:
        return False


def wait_for(check, what: str, seconds: int) -> None:
    deadline = time.time() + seconds
    while time.time() < deadline:
        if check():
            return
        time.sleep(1)
    raise TimeoutError(f"{what} did not come up within {seconds} s")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--no-vercel", action="store_true", help="do not rebuild the live page")
    args = ap.parse_args()
    local = f"http://127.0.0.1:{args.port}"
    if healthy(local):
        sys.exit(f"Something is already running on port {args.port}; stop it first (or use --port).")

    procs: list[subprocess.Popen] = []
    try:
        print("Starting the server (loading the models takes about 20 s)...", flush=True)
        env = {**os.environ, "ALLOWED_ORIGINS": f"{PAGE},http://localhost:5173"}
        procs.append(subprocess.Popen([sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(args.port)],
                                      cwd=ROOT / "backend", env=env))
        wait_for(lambda: healthy(local), "The server", 180)

        print("Opening the Cloudflare tunnel...", flush=True)
        tunnel = subprocess.Popen([find_cloudflared(), "tunnel", "--no-autoupdate", "--url", local],
                                  stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, encoding="utf-8",
                                  errors="replace")
        procs.append(tunnel)
        found: list[str] = []

        def read_log() -> None:  # keep draining the log, or cloudflared stalls when the pipe fills
            for line in tunnel.stderr:
                match = TUNNEL_URL.search(line)
                if match and not found:
                    found.append(match.group(0))
                elif " ERR " in line and found:
                    print("  tunnel:", line.strip(), flush=True)

        threading.Thread(target=read_log, daemon=True).start()
        wait_for(lambda: bool(found) or tunnel.poll() is not None, "The tunnel address", 60)
        if not found:
            sys.exit("cloudflared stopped before giving an address.")
        public = found[0]
        wait_for(lambda: healthy(public), "The public address", 90)  # its DNS name can take a few seconds
        print(f"Public server address: {public}", flush=True)

        if not args.no_vercel:
            subprocess.run([sys.executable, str(ROOT / "deploy" / "push_vercel.py"), "--api", public], check=True)

        print("\n" + "=" * 64)
        print(f"  Demo is live:  {PAGE}" if not args.no_vercel else f"  Server is public at:  {public}")
        print("  Keep this window open. Press Ctrl+C to stop the demo.")
        print("=" * 64 + "\n", flush=True)
        while all(p.poll() is None for p in procs):
            time.sleep(1)
        print("The server or the tunnel stopped unexpectedly.")
    except KeyboardInterrupt:
        print("\nStopping the demo...")
    finally:
        for p in reversed(procs):
            if p.poll() is None:
                p.terminate()
                try:
                    p.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    p.kill()
        print("Stopped. The live page's photo, chat and commands are offline until the next demo.")


if __name__ == "__main__":
    main()
