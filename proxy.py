#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""节点工作流本地代理（零依赖，Python 标准库）。

为什么需要：火山方舟实际响应（尤其 401 等错误响应）不带
access-control-allow-origin，浏览器从 file:// 直连时读不到响应，
只报 Failed to fetch。本代理在 localhost 提供静态文件，并把
/ark/* 转发到 https://ark.cn-beijing.volces.com/*、/deepseek/* 转发到
https://api.deepseek.com/*（Agent 文本模型）后补 CORS 头，
浏览器就能正常读到成功与错误响应。Key 只经本机转发，不落盘不记录。
"""
import os
import sys
import urllib.request
import urllib.error
import webbrowser
import ipaddress
import urllib.parse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "8765"))
UPSTREAM = os.environ.get("ARK_UPSTREAM", "https://ark.cn-beijing.volces.com").rstrip("/")
DEEPSEEK_UPSTREAM = os.environ.get("DEEPSEEK_UPSTREAM", "https://api.deepseek.com").rstrip("/")
ROOT = os.path.dirname(os.path.abspath(__file__))
HOP = {"host", "connection", "content-length", "transfer-encoding",
       "keep-alive", "proxy-authorization", "te", "trailer", "upgrade"}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (self.command, self.path.split("?")[0]))

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS")
        self.send_header("Access-Control-Allow-Headers",
                         self.headers.get("Access-Control-Request-Headers",
                                          "Authorization,Content-Type"))
        self.send_header("Access-Control-Max-Age", "86400")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _proxy(self, prefix="/ark", upstream=None):
        path = self.path[len(prefix):] or "/"
        url = (upstream or UPSTREAM) + path
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else None
        headers = {k: v for k, v in self.headers.items()
                   if k.lower() not in HOP}
        req = urllib.request.Request(url, data=body, headers=headers,
                                     method=self.command)
        try:
            resp = urllib.request.urlopen(req, timeout=300)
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
                    or host.endswith(".local"):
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
            resp = urllib.request.urlopen(req, timeout=120)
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
        if self.path == "/ark" or self.path.startswith("/ark/"):
            self._proxy()
        elif self.path == "/deepseek" or self.path.startswith("/deepseek/"):
            self._proxy("/deepseek", DEEPSEEK_UPSTREAM)
        elif self.command == "GET" and self.path.startswith("/media?"):
            self._media()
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
    print("方舟接口经 /ark/、DeepSeek 经 /deepseek/、生成结果经 /media 转发并补 CORS 头。关掉这个窗口即停止。")
    if "--no-open" not in sys.argv:
        try:
            webbrowser.open(url)
        except Exception:
            pass
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
