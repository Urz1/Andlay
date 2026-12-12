#!/usr/bin/env bash
# Stops the demo services started by demo-up.sh.
pkill -f "apps/api/dist/server.js"
pkill -f "uvicorn server:app --host 0.0.0.0 --port 4062"
pkill -f "dist/demoReplay.js"
echo stopped
