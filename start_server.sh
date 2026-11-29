#!/bin/bash

# Voice-Modulated Typography Visualizer Startup Script

echo "🎙️ Voice-Modulated Typography Visualizer"
echo "========================================="

# Check if we're in the right directory
if [ ! -f "requirements.txt" ]; then
    echo "❌ Error: Please run this script from the project root directory"
    echo "Expected files: requirements.txt, scripts/, visual/"
    exit 1
fi

# Check Python installation
if ! command -v python3 &> /dev/null; then
    echo "❌ Error: Python 3 is required but not installed"
    echo "Please install Python 3 and try again"
    exit 1
fi

echo "🐍 Python found: $(python3 --version)"

# Reuse the installed environment without reinstalling packages on every launch.
if [ -x ".venv/bin/python" ]; then
    PYTHON=".venv/bin/python"
elif [ -x "venv/bin/python" ]; then
    PYTHON="venv/bin/python"
else
    echo "❌ No virtual environment found."
    echo "Run: python3 -m venv .venv && .venv/bin/python -m pip install -r requirements.txt"
    exit 1
fi

export VOICE_SERVER_HOST="${VOICE_SERVER_HOST:-127.0.0.1}"
export VOICE_SERVER_PORT="${VOICE_SERVER_PORT:-5002}"

# Start the server
echo ""
echo "🚀 Starting WebSocket server..."
echo "Server will run on ws://${VOICE_SERVER_HOST}:${VOICE_SERVER_PORT}"
echo ""
echo "Next steps:"
echo "1. Keep this terminal running"
echo "2. In another terminal run: ${PYTHON} -m http.server 8001 --bind 127.0.0.1 --directory visual"
echo "3. Open http://127.0.0.1:8001/real_voice_typography.html"
echo "4. Click 'Connect', then 'Start Recording' and speak!"
echo ""
echo "Press Ctrl+C to stop the server"
echo ""

exec "$PYTHON" scripts/main_server.py
