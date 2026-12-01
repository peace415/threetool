#!/bin/bash
cd "$(dirname "$0")"

echo "============================================"
echo "  ThreeTool - 3D Scene Editor"
echo "============================================"
echo

PORT=4173
DIR="$(dirname "$0")"

# ---------- Layer 1: Node.js ----------
if command -v node &>/dev/null; then
    echo "[1/3] Node.js found >> starting..."
    node "$DIR/local-server.mjs" --open
    NODE_EXIT=$?
    if [ "$NODE_EXIT" -eq 2 ]; then
        echo "Existing editor service reused; this window can stay closed."
        exit 0
    fi
    if [ "$NODE_EXIT" -eq 0 ]; then exit 0; fi
    echo "Node exited with error, falling back..."
fi

# ---------- Layer 2: Python 3 (macOS 自带) ----------
if command -v python3 &>/dev/null; then
    echo "[2/3] Python 3 found >> starting on port $PORT..."
    echo "Keep this window open to keep the server running."
    python3 -m http.server $PORT --bind 127.0.0.1 --directory "$DIR" &
    SERVER_PID=$!
    sleep 2
    open "http://127.0.0.1:$PORT/"
    wait $SERVER_PID
    exit 0
fi

# ---------- Layer 3: 都没有 ----------
echo ""
echo "Neither Node.js nor Python 3 was found."
echo ""
echo "Please install one of them:"
echo "  Node.js:  https://nodejs.org/  (LTS version)"
echo "  Python 3: comes pre-installed on macOS 10.15+"
echo ""
read -p "Press Enter to close..."
exit 1
