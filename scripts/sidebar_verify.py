"""Sidebar verification helper: create/delete a TEMP long-titled lab.

Step create: python sidebar_verify.py create  -> prints lab id
Step delete: python sidebar_verify.py delete <lab_id>
Uses the same cookie/csrf flow as smoke_test.py. No secrets printed.
"""
import json
import sys
import urllib.parse
import urllib.request

BASE = "http://localhost:3000"
EMAIL = "superadmin@atomcode.dev"
PASSWORD = "Mr@1811321"
LONG_TITLE = ("TEMP QA very long lab title — " + "sidebar truncation verification " * 8)[:220]


class Sess:
    def __init__(self):
        self.jar = {}

    def req(self, path, data=None, method=None):
        url = BASE + path
        body = None
        headers = {"Content-Type": "application/json"}
        if self.jar:
            headers["Cookie"] = "; ".join(f"{k}={v}" for k, v in self.jar.items())
        if data is not None:
            body = json.dumps(data).encode()
        req = urllib.request.Request(url, data=body, headers=headers, method=method or ("POST" if data else "GET"))
        resp = urllib.request.urlopen(req)
        for h in resp.headers.get_all("Set-Cookie") or []:
            kv = h.split(";")[0]
            k, _, v = kv.partition("=")
            self.jar[k.strip()] = v.strip()
        raw = resp.read().decode()
        return json.loads(raw) if raw.strip().startswith(("{", "[")) else raw

    def login(self):
        csrf = self.req("/api/auth/csrf")
        form = urllib.parse.urlencode({
            "csrfToken": csrf["csrfToken"], "email": EMAIL, "password": PASSWORD, "json": "true",
        }).encode()
        req = urllib.request.Request(BASE + "/api/auth/callback/credentials", data=form,
                                     headers={"Content-Type": "application/x-www-form-urlencoded",
                                              "Cookie": "; ".join(f"{k}={v}" for k, v in self.jar.items())})
        resp = urllib.request.urlopen(req)
        for h in resp.headers.get_all("Set-Cookie") or []:
            kv = h.split(";")[0]
            k, _, v = kv.partition("=")
            self.jar[k.strip()] = v.strip()
        return self.req("/api/auth/session")


def main():
    mode = sys.argv[1]
    s = Sess()
    sess = s.login()
    assert sess.get("user"), "login failed"
    if mode == "create":
        courses = s.req("/api/courses")
        course = next(
            (c for c in courses if c["title"] == "Solution Architect Associate"),
            courses[0],
        )
        lab = s.req("/api/labs", {"courseId": course["id"], "title": LONG_TITLE})
        print(lab["id"])
    elif mode == "delete":
        lab_id = sys.argv[2]
        s.req(f"/api/labs/{lab_id}", method="DELETE")
        print("deleted")
    else:
        raise SystemExit("unknown mode")


if __name__ == "__main__":
    main()
