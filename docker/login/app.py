"""Login service for the ILD-SemiSegTool deployment.

- GET/POST /login, GET /logout: the login page and session cookie.
- GET/POST /signup, GET /signup/ready: self sign-up with the invite code
  (REGISTRATION_CODE in docker/.env; no code = sign-up off). A new account's
  study storage (its own Orthanc) is created by the host within a minute
  (`manage.sh sync-users`, run by cron); /signup/ready waits for it.
- GET /auth/check: called by the gateway (Caddy forward_auth) before every
  request; answers 200 + X-User for a valid session, otherwise sends the
  browser to /login (or 401 for background requests).
- CLI (run via ../manage.sh): add-user, passwd, remove-user, list.

Users live in /data/users.json as scrypt hashes; the cookie is signed with
/data/secret.key and includes a fingerprint of the user's password hash, so
changing a password (or removing the user) logs out every device at once.
Logging out ends that session on the server too (/data/revoked.json lists
logged-out sessions until they'd have expired anyway), so a copied cookie
stops working at logout.

Password guessing is slowed down per username (5 failures -> wait a minute)
and per client address (20 failures in 10 minutes -> wait). An unknown
username takes as long to answer as a wrong password, so the answer time
doesn't reveal which usernames exist.
"""

import base64
import fcntl
import getpass
import hashlib
import hmac
import html
import json
import os
import re
import secrets
import sys
import threading
import time
from pathlib import Path
from urllib.parse import quote

DATA = Path(os.environ.get("LOGIN_DATA_DIR", "/data"))
USERS_FILE = DATA / "users.json"
SECRET_FILE = DATA / "secret.key"
REVOKED_FILE = DATA / "revoked.json"
FAILURES_FILE = DATA / "failures.json"
SESSION_HOURS = float(os.environ.get("SESSION_HOURS", "12"))
REGISTRATION_CODE = os.environ.get("REGISTRATION_CODE", "").strip()
COOKIE = "ild_session"
# Same rule as backend/lib/user_context.py: usernames become container
# names (orthanc-<user>) and folder names.
USERNAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,31}$")

_lock = threading.Lock()


# --- users -----------------------------------------------------------------


_users_cache = (None, {})  # (file mtime, users) - /auth/check runs on every image request


def load_users():
    global _users_cache
    try:
        mtime = USERS_FILE.stat().st_mtime_ns
    except FileNotFoundError:
        return {}
    if _users_cache[0] != mtime:
        _users_cache = (mtime, json.loads(USERS_FILE.read_text()))
    return _users_cache[1]


class users_lock:
    """Exclusive lock on the account list across processes (the app's
    workers and the CLI) for a read-change-save."""

    def __enter__(self):
        DATA.mkdir(parents=True, exist_ok=True)
        self.f = open(DATA / "users.lock", "w")
        fcntl.flock(self.f, fcntl.LOCK_EX)
        return self

    def __exit__(self, *exc):
        self.f.close()


def save_users(users):
    DATA.mkdir(parents=True, exist_ok=True)
    tmp = USERS_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(users, indent=2, sort_keys=True))
    tmp.replace(USERS_FILE)


def hash_password(password):
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return "scrypt$" + base64.b64encode(salt).decode() + "$" + base64.b64encode(digest).decode()


def check_password(password, stored):
    try:
        _, salt, digest = stored.split("$")
        actual = hashlib.scrypt(password.encode(), salt=base64.b64decode(salt), n=2**14, r=8, p=1)
        return hmac.compare_digest(actual, base64.b64decode(digest))
    except (ValueError, TypeError):
        return False


# --- sessions --------------------------------------------------------------


def secret_key():
    if not SECRET_FILE.exists():
        DATA.mkdir(parents=True, exist_ok=True)
        SECRET_FILE.write_bytes(secrets.token_bytes(32))
        SECRET_FILE.chmod(0o600)
    return SECRET_FILE.read_bytes()


def _sign(user, expires, password_hash):
    msg = f"{user}|{expires}|{password_hash}".encode()
    return hmac.new(secret_key(), msg, hashlib.sha256).hexdigest()


def make_session(user, password_hash):
    expires = int(time.time() + SESSION_HOURS * 3600)
    return f"{user}|{expires}|{_sign(user, expires, password_hash)}"


def session_user(token):
    """Username for a valid, unexpired, not logged-out session token, else None."""
    try:
        user, expires, sig = (token or "").split("|")
        expires = int(expires)
    except ValueError:
        return None
    entry = load_users().get(user)
    if not entry or expires < time.time():
        return None
    if not hmac.compare_digest(sig, _sign(user, expires, entry["password"])):
        return None
    return None if sig in load_revoked() else user


# Logged-out sessions: {signature: expiry}. Shared by the app's worker
# processes through the file (cached by mtime - checked on every request).
_revoked_cache = (None, {})


def load_revoked():
    global _revoked_cache
    try:
        mtime = REVOKED_FILE.stat().st_mtime_ns
    except FileNotFoundError:
        return {}
    if _revoked_cache[0] != mtime:
        try:
            _revoked_cache = (mtime, json.loads(REVOKED_FILE.read_text()))
        except (ValueError, OSError):
            return _revoked_cache[1]
    return _revoked_cache[1]


def revoke(token):
    """Ends a valid session for good (logout). Entries are dropped once the
    session would have expired anyway, so the file stays small."""
    if not session_user(token):
        return
    _, expires, sig = token.split("|")
    DATA.mkdir(parents=True, exist_ok=True)
    with open(DATA / "revoked.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)  # the other worker may be writing too
        try:
            revoked = json.loads(REVOKED_FILE.read_text())
        except (FileNotFoundError, ValueError):
            revoked = {}
        now = time.time()
        revoked = {s: e for s, e in revoked.items() if e > now}
        revoked[sig] = int(expires)
        tmp = REVOKED_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(revoked))
        tmp.replace(REVOKED_FILE)


# --- failed logins -----------------------------------------------------------
# Shared by the worker processes through a locked file:
# {"user": {name: [count, last time]}, "ip": {address: [failure times]}}.

USER_LIMIT, USER_WAIT = 5, 60  # 5 failures for one username -> wait a minute
IP_LIMIT, IP_WINDOW = 20, 600  # 20 failures from one address in 10 min -> wait


def _with_failures(change):
    """Runs change(failures) under the file lock, saves its changes, returns its result."""
    DATA.mkdir(parents=True, exist_ok=True)
    with open(DATA / "failures.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            data = json.loads(FAILURES_FILE.read_text())
        except (FileNotFoundError, ValueError):
            data = {}
        data.setdefault("user", {})
        data.setdefault("ip", {})
        now = time.time()
        # Forget old entries, so guessing many names can't grow the file forever.
        data["user"] = {k: v for k, v in data["user"].items() if now - v[1] < 3600}
        data["ip"] = {k: [t for t in v if now - t < IP_WINDOW] for k, v in data["ip"].items()}
        data["ip"] = {k: v for k, v in data["ip"].items() if v}
        result = change(data, now)
        tmp = FAILURES_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(data))
        tmp.replace(FAILURES_FILE)
        return result


def login_blocked(username, client):
    """None, or why this attempt is refused before even checking the password."""

    def check(data, now):
        if len(data["ip"].get(client, [])) >= IP_LIMIT:
            return "ip"
        count, last = data["user"].get(username, [0, 0])
        return "user" if count >= USER_LIMIT and now - last < USER_WAIT else None

    return _with_failures(check)


def record_failure(username, client):
    def add(data, now):
        count, _ = data["user"].get(username, [0, 0])
        data["user"][username] = [count + 1, now]
        data["ip"].setdefault(client, []).append(now)

    _with_failures(add)


def clear_failures(username):
    _with_failures(lambda data, now: data["user"].pop(username, None))


# --- web app ---------------------------------------------------------------


def create_app():
    from fastapi import FastAPI, Form, Request
    from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    page = (Path(__file__).parent / "login.html").read_text()
    signup_page_html = (Path(__file__).parent / "signup.html").read_text()
    ready_page_html = (Path(__file__).parent / "ready.html").read_text()
    # Checked instead when the username doesn't exist, so that answer takes as
    # long as a wrong password.
    dummy_hash = hash_password(secrets.token_hex(16))

    def safe_next(target):
        # Only same-site paths - never redirect a user off to another site.
        return target if target and target.startswith("/") and not target.startswith("//") else "/"

    def login_page(next_url, error="", status=200):
        body = (
            page.replace("{{next}}", html.escape(next_url, quote=True))
            .replace("{{error}}", f'<p class="error">{html.escape(error)}</p>' if error else "")
            .replace(
                "{{signup}}",
                '<p class="alt">No account? <a href="/signup">Create one</a> (invite code required).</p>'
                if REGISTRATION_CODE
                else "",
            )
        )
        return HTMLResponse(body, status_code=status, headers={"Cache-Control": "no-store"})

    @app.get("/auth/check")
    def auth_check(request: Request):
        user = session_user(request.cookies.get(COOKIE))
        if user:
            admin = "1" if load_users().get(user, {}).get("admin") else "0"
            return Response(status_code=200, headers={"X-User": user, "X-User-Admin": admin})
        # Page loads get sent to the login form; background requests
        # (images, API calls) just get 401.
        if request.headers.get("x-forwarded-method", "GET") == "GET" and "text/html" in request.headers.get(
            "accept", ""
        ):
            back = request.headers.get("x-forwarded-uri", "/")
            return RedirectResponse(f"/login?next={quote(safe_next(back))}", status_code=302)
        return JSONResponse({"detail": "Not logged in"}, status_code=401)

    @app.get("/login")
    def login_form(next: str = "/"):
        return login_page(safe_next(next))

    @app.post("/login")
    def login(request: Request, username: str = Form(""), password: str = Form(""), next: str = Form("/")):
        username = username.strip().lower()
        # The gateway sets X-Forwarded-For to the real client (the first entry).
        client = request.headers.get("x-forwarded-for", request.client.host if request.client else "?").split(",")[0].strip()
        blocked = login_blocked(username, client)
        if blocked == "ip":
            print(f"login blocked from={client} ({IP_LIMIT}+ failures in {IP_WINDOW // 60} min)", flush=True)
            return login_page(safe_next(next), "Too many failed attempts - wait a few minutes and try again.", 429)
        if blocked == "user":
            return login_page(safe_next(next), "Too many attempts - wait a minute and try again.", 429)

        entry = load_users().get(username)
        password_ok = check_password(password, entry["password"] if entry else dummy_hash)
        if not entry or not password_ok:
            record_failure(username, client)
            print(f"login failed user={username} from={client}" + ("" if entry else " (no such user)"), flush=True)
            return login_page(safe_next(next), "Wrong username or password.", 401)

        clear_failures(username)
        print(f"login ok user={username} from={client}", flush=True)
        response = RedirectResponse(safe_next(next), status_code=303)
        response.set_cookie(
            COOKIE,
            make_session(username, entry["password"]),
            max_age=int(SESSION_HOURS * 3600),
            httponly=True,
            samesite="lax",
            secure=request.headers.get("x-forwarded-proto") == "https",
            path="/",
        )
        return response

    def signup_page(error="", username="", status=200, code=""):
        if not REGISTRATION_CODE:
            body = signup_page_html.replace("{{form_style}}", "display:none").replace(
                "{{error}}", '<p class="error">Sign-up is off - ask the administrator for an account.</p>'
            )
        else:
            body = signup_page_html.replace("{{form_style}}", "").replace(
                "{{error}}", f'<p class="error">{html.escape(error)}</p>' if error else ""
            )
        body = (
            body.replace("{{username}}", html.escape(username, quote=True))
            .replace("{{code}}", html.escape(code, quote=True))
            .replace("{{min}}", str(MIN_PASSWORD_LENGTH))
        )
        return HTMLResponse(body, status_code=status, headers={"Cache-Control": "no-store"})

    @app.get("/signup")
    def signup_form():
        return signup_page()

    @app.post("/signup")
    def signup(
        request: Request,
        username: str = Form(""),
        password: str = Form(""),
        password2: str = Form(""),
        code: str = Form(""),
    ):
        # The page sends the form in the background (Accept: application/json),
        # so a mistake doesn't reload it and clear what was typed; it gets
        # {error, field} back. Without JavaScript: the page again, refilled.
        wants_json = "application/json" in request.headers.get("accept", "")

        def fail(message, field, status):
            if wants_json:
                return JSONResponse({"error": message, "field": field}, status_code=status)
            return signup_page(message, username, status, code)

        if not REGISTRATION_CODE:
            return fail("Sign-up is off - ask the administrator for an account.", None, 403)
        username = username.strip().lower()
        client = request.headers.get("x-forwarded-for", request.client.host if request.client else "?").split(",")[0].strip()
        if login_blocked("#signup", client) == "ip":
            return fail("Too many failed attempts - wait a few minutes and try again.", None, 429)
        if not hmac.compare_digest(code.strip().encode(), REGISTRATION_CODE.encode()):
            record_failure("#signup", client)
            print(f"signup refused user={username} from={client} (wrong invite code)", flush=True)
            return fail("Wrong invite code - check it with your team.", "code", 403)
        if not USERNAME_RE.match(username):
            return fail(
                "Username: 1-32 characters - lowercase letters, digits, '-' or '_', starting with a letter or digit.",
                "username",
                400,
            )
        if len(password) < MIN_PASSWORD_LENGTH:
            return fail(f"Password: at least {MIN_PASSWORD_LENGTH} characters.", "password", 400)
        if password != password2:
            return fail("The two passwords don't match.", "password2", 400)
        with users_lock():
            users = load_users()
            if username in users:
                return fail("That username is taken - choose another.", "username", 409)
            users[username] = {"password": hash_password(password), "admin": False, "self_signup": int(time.time())}
            save_users(users)
            entry = users[username]
        print(f"signup ok user={username} from={client}", flush=True)
        response = (
            JSONResponse({"next": "/signup/ready"})
            if wants_json
            else RedirectResponse("/signup/ready", status_code=303)
        )
        response.set_cookie(
            COOKIE,
            make_session(username, entry["password"]),
            max_age=int(SESSION_HOURS * 3600),
            httponly=True,
            samesite="lax",
            secure=request.headers.get("x-forwarded-proto") == "https",
            path="/",
        )
        return response

    @app.get("/signup/ready")
    def signup_ready():
        # Waits (in the browser) until the new account's study storage answers.
        return HTMLResponse(ready_page_html, headers={"Cache-Control": "no-store"})

    @app.get("/logout")
    def logout(request: Request):
        revoke(request.cookies.get(COOKIE))  # this session ends on the server too
        response = RedirectResponse("/login", status_code=303)
        response.delete_cookie(COOKIE, path="/")
        return response

    @app.get("/healthz")
    def healthz():
        return {"ok": True, "users": len(load_users())}

    return app


# --- CLI -------------------------------------------------------------------


MIN_PASSWORD_LENGTH = 8


def _ask_password():
    scripted = os.environ.get("NEW_PASSWORD")
    if scripted:
        if len(scripted) < MIN_PASSWORD_LENGTH:
            sys.exit(f"Password must be at least {MIN_PASSWORD_LENGTH} characters.")
        return scripted
    # Typed at a terminal: explain a mistake and ask again instead of quitting.
    for _ in range(3):
        password = getpass.getpass(f"Password (at least {MIN_PASSWORD_LENGTH} characters): ")
        if len(password) < MIN_PASSWORD_LENGTH:
            print(f"Too short - at least {MIN_PASSWORD_LENGTH} characters. Try again.")
            continue
        if password != getpass.getpass("Repeat password: "):
            print("The two passwords don't match. Try again.")
            continue
        return password
    sys.exit("No password set - nothing changed.")


def cli(argv):
    usage = "usage: app.py add-user NAME [--admin] | passwd NAME | remove-user NAME | list"
    if not argv:
        sys.exit(usage)
    cmd, args = argv[0], argv[1:]
    with _lock, users_lock():
        users = load_users()
        if cmd == "list":
            for name in sorted(users):
                print(name + ("  (admin)" if users[name].get("admin") else ""))
            return
        if not args:
            sys.exit(usage)
        name = args[0].strip().lower()
        if cmd == "add-user":
            if not USERNAME_RE.match(name):
                sys.exit("Username: 1-32 characters, lowercase letters, digits, '-' or '_', starting with a letter/digit.")
            if name in users:
                sys.exit(f"User '{name}' already exists (use passwd to change the password).")
            users[name] = {"password": hash_password(_ask_password()), "admin": "--admin" in args}
            save_users(users)
            print(f"Added user '{name}'.")
        elif cmd == "passwd":
            if name not in users:
                sys.exit(f"No user '{name}'.")
            users[name]["password"] = hash_password(_ask_password())
            save_users(users)
            print(f"Password changed for '{name}' (their other sessions are logged out).")
        elif cmd == "remove-user":
            if users.pop(name, None) is None:
                sys.exit(f"No user '{name}'.")
            save_users(users)
            print(f"Removed user '{name}'.")
        else:
            sys.exit(usage)


if __name__ == "__main__":
    cli(sys.argv[1:])
else:
    app = create_app()
