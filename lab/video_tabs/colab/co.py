import socket, json, sys, os
def ask(q, wait=900):
    s = socket.socket(socket.AF_UNIX); s.settimeout(wait); s.connect(os.path.join(os.path.dirname(os.path.abspath(__file__)), "s.sock")); s.sendall(json.dumps(q).encode() + b"\n"); b = b""
    while True:
        x = s.recv(1 << 20)
        if not x: break
        b += x
    return json.loads(b)
if __name__ == "__main__":
    q = {"list": True} if sys.argv[1] == "list" else {"tool": sys.argv[1], "args": json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}}; r = ask(q)
    if isinstance(r, list): [print(t["name"], "|", (t["description"] or "")[:300], "|", json.dumps(t["schema"].get("properties", {}))[:500]) for t in r]
    else: print("ERROR" if r["error"] else "", "\n".join(r["content"])[:20000])
