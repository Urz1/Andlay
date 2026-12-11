"""Local neural voice service: Kokoro text-to-speech and Whisper speech-to-text.
Run: .venv/bin/uvicorn server:app --host 0.0.0.0 --port 4062
Optional bearer token in VOICE_TOKEN. Nothing is sent to any outside service."""
import io, os
import numpy as np
import soundfile as sf
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import Response

HERE = os.path.dirname(__file__)
app = FastAPI()
_tts = None
_stt = None


def tts():
    global _tts
    if _tts is None:
        from kokoro_onnx import Kokoro
        _tts = Kokoro(os.path.join(HERE, "models/kokoro-v1.0.int8.onnx"), os.path.join(HERE, "models/voices-v1.0.bin"))
    return _tts


def stt():
    global _stt
    if _stt is None:
        from faster_whisper import WhisperModel
        _stt = WhisperModel(os.environ.get("WHISPER_MODEL", "small.en"), device="cpu", compute_type="int8")
    return _stt


def check(auth: str | None):
    tok = os.environ.get("VOICE_TOKEN")
    if tok and auth != f"Bearer {tok}":
        raise HTTPException(401, "unauthorized")


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/tts")
def speak(text: str = Form(...), voice: str = Form("af_heart"), speed: float = Form(1.0), authorization: str | None = Header(None)):
    check(authorization)
    text = text.strip()[:600]
    if not text:
        raise HTTPException(400, "empty")
    samples, rate = tts().create(text, voice=voice, speed=speed, lang="en-us")
    buf = io.BytesIO()
    sf.write(buf, samples, rate, format="WAV")
    return Response(buf.getvalue(), media_type="audio/wav")


@app.post("/stt")
def listen(audio: UploadFile = File(...), vocabulary: str = Form(""), authorization: str | None = Header(None)):
    check(authorization)
    path = f"/tmp/stt-{os.getpid()}-{id(audio)}"
    with open(path, "wb") as f:
        f.write(audio.file.read())
    try:
        prompt = ("Bus stops in Addis Ababa: " + vocabulary) if vocabulary else None
        data, rate = sf.read(path, dtype="float32", always_2d=True)
        data = data.mean(axis=1)
        if rate != 16000:
            data = np.interp(np.linspace(0, len(data) - 1, int(len(data) * 16000 / rate)), np.arange(len(data)), data).astype("float32")
        segs, _ = stt().transcribe(data, language="en", initial_prompt=prompt, beam_size=5, vad_filter=True)
        return {"text": " ".join(s.text.strip() for s in segs).strip()}
    finally:
        os.remove(path)
