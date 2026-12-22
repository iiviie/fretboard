"""Keeps one Colab page connected; takes commands on a private unix socket: {"tool": name, "args": {...}} or {"list": true}"""
import asyncio, json, os, sys, secrets
import websockets
from websockets.typing import Subprotocol
from fastmcp import Client
from colab_mcp.websocket_server import ColabWebSocketServer, COLAB, SCRATCH_PATH
from colab_mcp.session import ColabTransport
HERE = os.path.dirname(os.path.abspath(__file__)); SOCK = os.path.join(HERE, "s.sock")
KEY = os.path.join(HERE, "key")
def key():
    """the same port and token every time, so a page can come back"""
    if os.path.exists(KEY): p, t = open(KEY).read().split(); return int(p), t
    p, t = 49500 + secrets.randbelow(900), secrets.token_urlsafe(16); f = os.open(KEY, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600); os.write(f, f"{p} {t}".encode()); os.close(f); return p, t
class Server(ColabWebSocketServer):
    async def __aenter__(s):
        s.port, s.token = key(); s._server = await websockets.serve(s._connection_handler, host=s.host, port=s.port, subprotocols=[Subprotocol("mcp")], origins=s.allowed_origins, process_request=s._validate_authorization, max_size=2 ** 28); return s
async def once():
    async with Server() as w:
        f = os.open(os.path.join(HERE, "url"), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600); os.write(f, f"{COLAB}{SCRATCH_PATH}#mcpProxyToken={w.token}&mcpProxyPort={w.port}".encode()); os.close(f); print("waiting", w.port, flush=True)
        async with Client(ColabTransport(w), timeout=3600) as c:
            print("connected", flush=True)
            async def serve(r, s):
                try:
                    q = json.loads(await r.readline())
                    if q.get("list"): o = [dict(name=t.name, description=t.description, schema=t.inputSchema) for t in await c.list_tools()]
                    else:
                        z = await c.call_tool(q["tool"], q.get("args", {}), timeout=q.get("timeout", 600), raise_on_error=False); o = dict(error=z.is_error, content=[getattr(b, "text", str(type(b))) for b in z.content])
                except Exception as e: o = dict(error=True, content=[f"{type(e).__name__}: {e}"])
                s.write(json.dumps(o).encode() + b"\n"); await s.drain(); s.close()
            if os.path.exists(SOCK): os.unlink(SOCK)
            v = await asyncio.start_unix_server(serve, SOCK, limit=2 ** 28); os.chmod(SOCK, 0o600)
            while w.connection_live.is_set(): await asyncio.sleep(1)
            print("page disconnected", flush=True)
async def main():
    while True:
        try: await once()
        except Exception as e: print("again after", type(e).__name__, str(e)[:120], flush=True)
        await asyncio.sleep(2)
asyncio.run(main())
