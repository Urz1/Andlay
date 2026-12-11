# Local neural voice

Kokoro (speech) and Whisper small.en (hearing), run on the same PC as the API. No outside service is called.

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install kokoro-onnx faster-whisper fastapi uvicorn python-multipart soundfile
# models/: kokoro-v1.0.int8.onnx and voices-v1.0.bin from the kokoro-onnx release "model-files-v1.0"
uvicorn server:app --host 0.0.0.0 --port 4062
```

The API proxies speech at `POST /v1/voice/tts`. A Super Admin can bring an ElevenLabs or OpenAI key under System → Voice provider.
The key is encrypted at rest (set `IM_SECRETS_KEY`), write-only, and never logged. The phone calls `/stt` here directly (`adb reverse tcp:4062 tcp:4062`).
