#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Nodal 本地代理（零依赖，Python 标准库）。

为什么需要：各厂商实际响应（尤其错误响应）常不带
access-control-allow-origin，浏览器直连读不到、只报 Failed to fetch。
本代理在 localhost 提供静态文件，并把 /proxy/<域名>/* 通用转发到
已知厂商域名（白名单）补 CORS 头；自定义域名须用户在页面确认后
经 /__proxy_allow 注册（只接受本机页面 Origin）才放行。
旧 /ark/*、/deepseek/* 路径保留兼容。内网/localhost 一律拒绝（防 SSRF）。
Key 只经本机转发，不落盘不记录。
"""
import os
import sys
import urllib.request
import urllib.error
import webbrowser
import ipaddress
import json
import socket
import threading
import urllib.parse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

VERSION = "v2026.12.31-1307"
PORT = int(os.environ.get("PORT", "8765"))
UPSTREAM = os.environ.get("ARK_UPSTREAM", "https://ark.cn-beijing.volces.com").rstrip("/")
DEEPSEEK_UPSTREAM = os.environ.get("DEEPSEEK_UPSTREAM", "https://api.deepseek.com").rstrip("/")
ROOT = os.path.dirname(os.path.abspath(__file__))
HOP = {"host", "connection", "content-length", "transfer-encoding",
       "keep-alive", "proxy-authorization", "te", "trailer", "upgrade",
       "cookie", "origin", "referer", "x-nodal-client", "x-nodal-allow",
       "set-cookie"}
STATIC_OK = {"/", "/index.html", "/style.css", "/app.js", "/README.md",
             "/favicon.ico"}
# 已知厂商域名白名单（后缀匹配）：方舟/DeepSeek/可灵/万相/Runway/Luma/Pika/海螺/OpenAI
PROXY_SUFFIXES = ("volces.com", "deepseek.com", "klingai.com", "aliyuncs.com",
                  "runwayml.com", "lumalabs.ai", "pika.art", "minimaxi.com",
                  "minimax.chat", "openai.com")
# 用户确认放行的自定义域名（内存，重启后页面会自动重新注册）
ALLOWED_HOSTS = set()
ALLOWED_LOCK = threading.Lock()
# 测试用上游覆盖（仅环境变量，请求无法指定）：NODAL_PROXY_MOCK=host=http://127.0.0.1:9000,...
MOCK_UPSTREAMS = {}
for _pair in os.environ.get("NODAL_PROXY_MOCK", "").split(","):
    if "=" in _pair:
        _h, _u = _pair.split("=", 1)
        MOCK_UPSTREAMS[_h.strip().lower()] = _u.strip().rstrip("/")


def _is_private_ip(ip):
    return (ip.is_private or ip.is_loopback or ip.is_link_local
            or ip.is_reserved or ip.is_multicast or ip.is_unspecified)


def host_allowed(host):
    """白名单或用户已确认放行，且不是内网/localhost。"""
    host = (host or "").lower()
    if not host or host == "localhost" or host.endswith(".local"):
        return False
    try:
        return not _is_private_ip(ipaddress.ip_address(host)) and False  # IP 字面量不代理
    except ValueError:
        pass
    if any(host == suf or host.endswith("." + suf) for suf in PROXY_SUFFIXES):
        return True
    with ALLOWED_LOCK:
        return host in ALLOWED_HOSTS


def resolves_public(host):
    """DNS 解析结果必须全是公网 IP，防域名指向内网（SSRF/rebinding）。"""
    if host in MOCK_UPSTREAMS:
        return True
    try:
        infos = socket.getaddrinfo(host, 443, proto=socket.IPPROTO_TCP)
    except Exception:
        return False
    if not infos:
        return False
    for info in infos:
        try:
            if _is_private_ip(ipaddress.ip_address(info[4][0])):
                return False
        except ValueError:
            return False
    return True


class _SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        u = urllib.parse.urlsplit(newurl)
        host = (u.hostname or "").lower()
        if u.scheme != "https" or not host or host == "localhost" \
                or host.endswith(".local") or not resolves_public(host):
            raise urllib.error.HTTPError(newurl, 403, "redirect blocked", headers, fp)
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is not None and urllib.parse.urlsplit(req.full_url).hostname != host:
            for h in ("Authorization", "X-api-key", "Cookie"):
                new.headers.pop(h, None)
                new.unredirected_hdrs.pop(h, None)
        return new


_OPENER = urllib.request.build_opener(_SafeRedirect)


def _urlopen(req, timeout=300):
    return _OPENER.open(req, timeout=timeout)


class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        path_only = urllib.parse.urlsplit(self.path).path
        if path_only in STATIC_OK or path_only.endswith((".html", ".js", ".css")):
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
            self.send_header("Pragma", "no-cache")
        super().end_headers()

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (self.command, self.path.split("?")[0]))

    def _allowed_origin(self):
        return self.headers.get("Origin", "") in (
            "http://localhost:%d" % PORT, "http://127.0.0.1:%d" % PORT)

    def _cors(self):
        if self._allowed_origin():
            self.send_header("Access-Control-Allow-Origin",
                             self.headers.get("Origin"))
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS")
        self.send_header("Access-Control-Allow-Headers",
                         self.headers.get("Access-Control-Request-Headers",
                                          "Authorization,Content-Type"))
        self.send_header("Access-Control-Max-Age", "86400")

    def do_OPTIONS(self):
        if not self._allowed_origin():
            self.send_error(403)
            return
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _proxy(self, prefix="/ark", upstream=None):
        path = self.path[len(prefix):] or "/"
        url = (upstream or UPSTREAM) + path
        length = min(int(self.headers.get("Content-Length") or 0), 64 * 1024 * 1024)
        body = self.rfile.read(length) if length else None
        headers = {k: v for k, v in self.headers.items()
                   if k.lower() not in HOP}
        req = urllib.request.Request(url, data=body, headers=headers,
                                     method=self.command)
        try:
            resp = _urlopen(req, timeout=300)
            status, rheaders, stream = resp.status, resp.headers, resp
        except urllib.error.HTTPError as e:
            status, rheaders, stream = e.code, e.headers, e
        except Exception as e:  # 断网/DNS/超时：回 JSON 并带 CORS，浏览器能读到原因
            data = ('{"error":{"code":"ProxyError","message":"本地代理转发失败：%s"}}'
                    % str(e).replace('"', "'")).encode("utf-8")
            self.send_response(502)
            self._cors()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        self.send_response(status)
        self._cors()
        for k, v in rheaders.items():
            if k.lower() not in HOP and not k.lower().startswith("access-control-"):
                self.send_header(k, v)
        self.end_headers()
        while True:
            chunk = stream.read(65536)
            if not chunk:
                break
            self.wfile.write(chunk)


    def _json(self, status, obj):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _proxy_allow(self):
        """注册用户确认放行的自定义域名。只接受本机页面 Origin，
        外部网站无法借此把代理变成开放代理。"""
        origin = self.headers.get("Origin", "")
        ok_origin = any(origin == "http://%s:%d" % (h, PORT)
                        for h in ("localhost", "127.0.0.1"))
        if not ok_origin or self.headers.get("X-Nodal-Allow") != "1":
            self._json(403, {"error": {"code": "Forbidden",
                                       "message": "只接受本机 Nodal 页面注册放行域名"}})
            return
        length = int(self.headers.get("Content-Length") or 0)
        try:
            hosts = json.loads(self.rfile.read(length) or b"{}").get("hosts", [])
        except Exception:
            hosts = []
        added = []
        for h in hosts:
            h = str(h).strip().lower()
            if h and h != "localhost" and not h.endswith(".local"):
                try:
                    ipaddress.ip_address(h)
                    continue  # IP 字面量不放行
                except ValueError:
                    pass
                with ALLOWED_LOCK:
                    ALLOWED_HOSTS.add(h)
                added.append(h)
        self._json(200, {"allowed": added})

    def _proxy_generic(self):
        """通用转发：/proxy/<域名>/<路径>，白名单或已确认域名才放行。"""
        rest = self.path[len("/proxy/"):]
        host, _, tail = rest.partition("/")
        host = urllib.parse.unquote(host).lower()
        if not host_allowed(host):
            self._json(403, {"error": {"code": "ProxyHostNotAllowed",
                "message": "域名 %s 不在已知厂商白名单，也未在页面确认放行，"
                           "本地代理不转发（内网/localhost 永不转发）" % host}})
            return
        if not resolves_public(host):
            self._json(403, {"error": {"code": "ProxyHostPrivate",
                "message": "域名 %s 解析到内网地址或无法解析，拒绝转发" % host}})
            return
        upstream = MOCK_UPSTREAMS.get(host, "https://" + host)
        self._proxy_to(upstream + "/" + tail)

    def _proxy_to(self, url):
        length = min(int(self.headers.get("Content-Length") or 0), 64 * 1024 * 1024)
        body = self.rfile.read(length) if length else None
        headers = {k: v for k, v in self.headers.items()
                   if k.lower() not in HOP}
        req = urllib.request.Request(url, data=body, headers=headers,
                                     method=self.command)
        try:
            resp = _urlopen(req, timeout=300)
            status, rheaders, stream = resp.status, resp.headers, resp
        except urllib.error.HTTPError as e:
            status, rheaders, stream = e.code, e.headers, e
        except Exception as e:
            self._json(502, {"error": {"code": "ProxyError",
                                       "message": "本地代理转发失败：%s" % e}})
            return
        self.send_response(status)
        self._cors()
        for k, v in rheaders.items():
            if k.lower() not in HOP and not k.lower().startswith("access-control-"):
                self.send_header(k, v)
        self.end_headers()
        while True:
            chunk = stream.read(65536)
            if not chunk:
                break
            self.wfile.write(chunk)

    def _media(self):
        """生成结果媒体转发：/media?url=<https 链接>。
        厂商临时链接多半无 CORS 头，浏览器直连下载失败、24 小时过期；
        经本机代理转发补 CORS 头后可存到本地。只允许 https 公网地址，
        拒绝 localhost/内网 IP，限 200MB，防被当开放代理滥用。"""
        qs = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
        url = (qs.get("url") or [""])[0]
        try:
            u = urllib.parse.urlsplit(url)
            host = (u.hostname or "").lower()
            if u.scheme != "https" or not host or host == "localhost" \
                    or host.endswith(".local") or u.username or u.password \
                    or (u.port and u.port != 443) or not resolves_public(host):
                raise ValueError("只允许 https 公网链接")
            try:
                ip = ipaddress.ip_address(host)
                if ip.is_private or ip.is_loopback or ip.is_link_local \
                        or ip.is_reserved or ip.is_multicast:
                    raise ValueError("拒绝内网地址")
            except ValueError as e:
                if "拒绝" in str(e) or "只允许" in str(e):
                    raise
                pass  # 域名，交给 DNS
        except Exception as e:
            data = ('{"error":{"code":"BadMediaUrl","message":"%s"}}'
                    % str(e).replace('"', "'")).encode("utf-8")
            self.send_response(400)
            self._cors()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        req = urllib.request.Request(url, headers={
            "User-Agent": "Mozilla/5.0 (node-workflow local proxy)"})
        try:
            resp = _urlopen(req, timeout=120)
        except urllib.error.HTTPError as e:
            resp = e
        except Exception as e:
            data = ('{"error":{"code":"ProxyError","message":"媒体下载转发失败：%s"}}'
                    % str(e).replace('"', "'")).encode("utf-8")
            self.send_response(502)
            self._cors()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        limit = 200 * 1024 * 1024
        length = resp.headers.get("Content-Length")
        if length and int(length) > limit:
            self.send_response(413)
            self._cors()
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_response(resp.status)
        self._cors()
        for k, v in resp.headers.items():
            if k.lower() not in HOP and not k.lower().startswith("access-control-"):
                self.send_header(k, v)
        self.end_headers()
        sent = 0
        while sent < limit:
            chunk = resp.read(min(65536, limit - sent))
            if not chunk:
                break
            self.wfile.write(chunk)
            sent += len(chunk)

    def _route(self):
        host_hdr = (self.headers.get("Host") or "").split(":")[0]
        if host_hdr not in ("localhost", "127.0.0.1"):
            self.send_error(403)
            return
        path_only = urllib.parse.urlsplit(self.path).path
        guarded = (path_only.startswith("/proxy/") or path_only.startswith("/ark")
                   or path_only.startswith("/deepseek") or path_only == "/media"
                   or path_only == "/__proxy_allow" or path_only == "/__exit")
        if guarded and not self._allowed_origin():
            self.send_error(403)
            return
        if guarded and path_only != "/__proxy_allow" \
                and self.headers.get("X-Nodal-Client") != "1":
            self.send_error(403)
            return
        self.send_response_only  # noqa
        if self.command == "GET" and not guarded and path_only not in STATIC_OK and path_only != "/__ping":
            self.send_error(404)
            return
        if self.command == "POST" and self.path == "/__proxy_allow":
            self._proxy_allow()
        elif self.path.startswith("/proxy/"):
            self._proxy_generic()
        elif self.path == "/ark" or self.path.startswith("/ark/"):
            self._proxy()
        elif self.path == "/deepseek" or self.path.startswith("/deepseek/"):
            self._proxy("/deepseek", DEEPSEEK_UPSTREAM)
        elif self.command == "GET" and self.path.startswith("/media?"):
            self._media()
        elif self.command == "GET" and path_only == "/__ping":
            body = ("nodal " + VERSION).encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif self.command == "POST" and path_only == "/__exit":
            body = b"bye"
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            threading.Thread(target=lambda: os._exit(0), daemon=True).start()
        elif self.command == "GET":
            super().do_GET()
        else:
            self.send_error(405)

    do_GET = _route
    do_POST = _route
    do_PUT = _route
    do_DELETE = _route


if __name__ == "__main__":
    os.chdir(ROOT)
    url = "http://localhost:%d/" % PORT
    print("节点工作流本地代理已启动：%s" % url)
    print("各厂商接口经 /proxy/<域名>/ 通用转发（白名单+用户确认域名）补 CORS 头，生成结果经 /media 转发。关掉这个窗口即停止。")
    if "--no-open" not in sys.argv:
        try:
            webbrowser.open(url)
        except Exception:
            pass
    import time as _time
    for _try in range(30):
        try:
            _srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
            break
        except OSError:
            # 端口被占：若是旧版 Nodal，请它退出后接管同一端口
            try:
                _ping = urllib.request.urlopen(
                    "http://127.0.0.1:%d/__ping" % PORT, timeout=2).read().decode().strip()
            except Exception:
                _ping = ""
            if _ping == "nodal " + VERSION:
                print("同版本已在运行，直接打开页面。")
                sys.exit(0)
            if _ping == "nodeflow" or _ping.startswith("nodal "):
                print("检测到旧版本服务，正在接管端口 %d ..." % PORT)
                try:
                    _req = urllib.request.Request(
                        "http://127.0.0.1:%d/__exit" % PORT, data=b"", method="POST",
                        headers={"Origin": "http://localhost:%d" % PORT,
                                 "X-Nodal-Client": "1"})
                    urllib.request.urlopen(_req, timeout=2).read()
                except Exception:
                    pass
            _time.sleep(0.3)
    else:
        print("端口 %d 被其他程序占用，启动失败。" % PORT)
        sys.exit(1)
    _srv.serve_forever()
