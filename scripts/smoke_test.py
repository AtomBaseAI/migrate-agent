#!/usr/bin/env python3
"""End-to-end smoke test for the new auth/user-management/module-flag features.
Runs against http://localhost:3000 and cleans up everything it creates."""
import json
import urllib.request
import http.cookiejar
import sys

BASE = "http://localhost:3000"


class Client:
    def __init__(self):
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def req(self, path, data=None, method=None):
        url = BASE + path
        body = None
        headers = {}
        if data is not None:
            body = json.dumps(data).encode()
            headers["Content-Type"] = "application/json"
        r = urllib.request.Request(url, data=body, headers=headers, method=method)
        try:
            with self.opener.open(r, timeout=60) as resp:
                raw = resp.read().decode()
                return resp.status, (json.loads(raw) if raw.strip().startswith(("{", "[")) else raw)
        except urllib.error.HTTPError as e:
            raw = e.read().decode()
            try:
                return e.code, json.loads(raw)
            except Exception:
                return e.code, raw

    def login(self, email, password):
        status, csrf = self.req("/api/auth/csrf")
        assert status == 200, csrf
        url = BASE + "/api/auth/callback/credentials"
        form = f"csrfToken={csrf['csrfToken']}&email={email}&password={password}&json=true".encode()
        r = urllib.request.Request(url, data=form, headers={"Content-Type": "application/x-www-form-urlencoded"}, method="POST")
        with self.opener.open(r, timeout=60) as resp:
            pass
        return self.req("/api/auth/session")[1]


def check(label, cond, extra=""):
    mark = "PASS" if cond else "FAIL"
    print(f"[{mark}] {label} {extra}")
    if not cond:
        sys.exit(1)


# ── 1. Superadmin login (also seeds the superadmin account) ──
super = Client()
sess = super.login("superadmin@atomcode.dev", "Mr@1811321")
check("superadmin login", sess.get("user", {}).get("role") == "superadmin", json.dumps(sess.get("user", {})))

# ── 2. List admin users ──
status, users = super.req("/api/admin-users")
check("GET /api/admin-users (superadmin)", status == 200 and any(u["role"] == "superadmin" for u in users),
      f"{len(users)} user(s)")
super_id = next((u["id"] for u in users if u["role"] == "superadmin"), None)

# ── 3. Create a regular admin ──
status, created = super.req("/api/admin-users", {"email": "qa-temp@atomcode.dev", "name": "QA Temp",
                                                 "password": "TempPass123", "role": "admin"}, method="POST")
check("POST create admin", status == 201 and created.get("role") == "admin", f"id={created.get('id')}")
temp_id = created["id"]

# ── 4. Temp admin login + role guard ──
temp = Client()
sess = temp.login("qa-temp@atomcode.dev", "TempPass123")
check("temp admin login (role=admin)", sess.get("user", {}).get("role") == "admin")
status, _ = temp.req("/api/admin-users")
check("role guard: admin blocked from user list", status == 401, f"status={status}")

# ── 5. Self-service: rename + password change ──
status, me = temp.req("/api/admin-users/me", {"name": "QA Temp Renamed"}, method="PATCH")
check("PATCH me: rename", status == 200 and me.get("name") == "QA Temp Renamed")
status, err = temp.req("/api/admin-users/me", {"currentPassword": "wrong", "newPassword": "NewPass1234"}, method="PATCH")
check("PATCH me: wrong current password rejected", status == 400, str(err))
status, me = temp.req("/api/admin-users/me", {"currentPassword": "TempPass123", "newPassword": "NewPass1234"}, method="PATCH")
check("PATCH me: password change", status == 200)

temp2 = Client()
sess = temp2.login("qa-temp@atomcode.dev", "NewPass1234")
check("re-login with new password", sess.get("user", {}).get("name") == "QA Temp Renamed")

# ── 6. Guardrails ──
status, err = super.req(f"/api/admin-users/{super_id}", {"role": "admin"}, method="PATCH")
check("cannot change own role", status == 400, str(err))
status, err = super.req(f"/api/admin-users/{super_id}", None, method="DELETE")
check("cannot delete superadmin/self", status == 400, str(err))

# ── 7. Superadmin resets temp admin's password, then edits, then deletes ──
status, r = super.req(f"/api/admin-users/{temp_id}", {"password": "ResetPass1234"}, method="PATCH")
check("superadmin resets admin password", status == 200)
temp3 = Client()
sess = temp3.login("qa-temp@atomcode.dev", "ResetPass1234")
check("login with reset password", bool(sess.get("user")))
status, r = super.req(f"/api/admin-users/{temp_id}", {"name": "QA Final", "role": "superadmin"}, method="PATCH")
check("superadmin edits name+role", status == 200 and r.get("role") == "superadmin")
status, r = super.req(f"/api/admin-users/{temp_id}", {"role": "admin"}, method="PATCH")
check("superadmin demotes back to admin", status == 200 and r.get("role") == "admin")
status, r = super.req(f"/api/admin-users/{temp_id}", None, method="DELETE")
check("superadmin deletes admin account", status == 200)
status, users = super.req("/api/admin-users")
check("deleted account gone", all(u["id"] != temp_id for u in users), f"{len(users)} user(s) remain")

# ── 8. Module flow/output hide flags (create → flag → verify → delete) ──
status, courses = super.req("/api/courses")
course_id = courses[0]["id"]
status, course = super.req(f"/api/courses/{course_id}")
lab_id = course["labs"][0]["id"]
status, mod = super.req("/api/modules", {"title": "__smoke_test_module__", "labId": lab_id}, method="POST")
check("create smoke-test module", status == 201, mod.get("id"))
mod_id = mod["id"]
status, r = super.req(f"/api/modules/{mod_id}", {"flowHidden": True, "outputHidden": True,
                                                 "title": "__smoke_test_module__ (flagged)"}, method="PUT")
check("PUT module flags", status == 200 and r.get("flowHidden") is True and r.get("outputHidden") is True)
status, pub = Client().req(f"/api/modules/{mod_id}")
check("public GET exposes flags (slide viewer reads them)", status == 200 and pub.get("flowHidden") is True)
status, _ = super.req(f"/api/modules/{mod_id}", None, method="DELETE")
check("delete smoke-test module (cleanup)", status == 200)

# ── 9. Data preservation ──
status, courses_after = Client().req("/api/courses")
check("public data intact", status == 200 and len(courses_after) == 10, f"{len(courses_after)} courses")

print("\nALL SMOKE TESTS PASSED")
