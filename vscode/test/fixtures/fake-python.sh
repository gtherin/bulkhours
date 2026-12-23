#!/bin/sh
# Stands for `python -m streamlit run <file> --server.port <port> ...`: serves
# the port, or fails as a broken dashboard does.
[ "$2" = streamlit ] || { echo "No module named $2" >&2; exit 1; }
exec node -e 'require("http").createServer((q, r) => r.end("ok")).listen(+process.argv[1], "127.0.0.1")' "$6"
