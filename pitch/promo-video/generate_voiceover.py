"""
Generate Indonesian promo voiceover tracks for Halfspace HyperFrames video.
Supports:
  - --provider edge   (default when no GEMINI_API_KEY; uses Microsoft Neural id-ID-ArdiNeural)
  - --provider gemini (uses Google Gemini TTS API via GEMINI_API_KEY, model gemini-2.5-flash-preview-tts)
Outputs 44.1kHz mono WAV files under assets/voice/ and exact durations in assets/voice/timings.json.
"""
import argparse
import asyncio
import base64
import json
import os
import subprocess
import urllib.request
from pathlib import Path

SCENES = [
    {
        "id": "01-hook",
        "text": "Pernahkah kalian bertanya, seberapa besar probabilitas Manchester United degradasi musim ini? Apalagi saat ini mereka terpuruk di peringkat sembilan belas dengan delapan poin dari tiga belas laga.",
    },
    {
        "id": "02-solution",
        "text": "Sekarang, pertanyaan sekompleks itu bisa langsung kalian tanyakan ke Halfspace. Cukup satu kalimat bahasa sehari-hari, tanpa SQL dan tanpa coding. Agent kami menarik klasemen asli dari PostgreSQL, menjalankan sepuluh ribu simulasi Monte Carlo di Python Sandbox, lalu langsung merender visualnya.",
    },
    {
        "id": "03-leagues",
        "text": "Fokus utama Halfspace adalah sepak bola Indonesia, khususnya Indonesia Super League atau Liga Satu, lengkap dengan regulasi starter U-23 lokal dan kuota pemain asing. Namun untuk demo dan komparasi lintas liga, kami juga menyertakan Top Lima Liga Eropa dan Liga Champions.",
    },
    {
        "id": "04-scouting",
        "text": "Butuh bek sayap Liga Satu untuk Dewa United dengan budget di bawah tiga ratus ribu Euro? Halfspace menyaring posisi murni, menghitung metrik bertahan P-Adj, lengkap dengan nilai pasar asli dalam Euro dan grafik kuadran scouting.",
    },
    {
        "id": "05-studio",
        "text": "Dari prediksi Starting Eleven lengkap dengan status pemain cedera dan diragukan, hingga Visual Studio dengan Pizza Chart, Spider Radar, serta custom HTML visual yang bisa langsung di-export ke PNG sekali klik.",
    },
    {
        "id": "06-cta",
        "text": "Dari dua hingga tiga jam riset manual, kini cukup kurang dari tiga puluh detik. Coba Halfspace sekarang juga di halfspace dot alfianhakim dot web dot id, langsung masuk lewat akun demo sekali klik.",
    },
]

OUT_DIR = Path(__file__).parent / "assets" / "voice"


def probe_duration(path: Path) -> float:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(path),
        ],
        text=True,
    ).strip()
    return round(float(out), 3)


async def synth_edge(scene: dict, wav_path: Path, voice: str = "id-ID-ArdiNeural") -> None:
    import edge_tts

    mp3_path = wav_path.with_suffix(".mp3")
    comm = edge_tts.Communicate(scene["text"], voice=voice, rate="+6%")
    await comm.save(str(mp3_path))
    subprocess.run(
        ["ffmpeg", "-y", "-i", str(mp3_path), "-ar", "44100", "-ac", "1", str(wav_path)],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    mp3_path.unlink(missing_ok=True)


def synth_gemini(scene: dict, wav_path: Path, api_key: str, model: str, voice: str) -> None:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    payload = {
        "contents": [
            {
                "parts": [
                    {
                        "text": (
                            "Bacakan narasi promo produk teknologi sepak bola berikut dalam Bahasa Indonesia "
                            "dengan intonasi energik, hangat, jelas, seperti presenter sports-tech modern:\n\n"
                            + scene["text"]
                        )
                    }
                ]
            }
        ],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {
                "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}
            },
        },
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    b64 = data["candidates"][0]["content"]["parts"][0]["inlineData"]["data"]
    pcm_bytes = base64.b64decode(b64)
    pcm_path = wav_path.with_suffix(".pcm")
    pcm_path.write_bytes(pcm_bytes)
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "s16le",
            "-ar",
            "24000",
            "-ac",
            "1",
            "-i",
            str(pcm_path),
            "-ar",
            "44100",
            "-ac",
            "1",
            str(wav_path),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    pcm_path.unlink(missing_ok=True)


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--provider", choices=["auto", "edge", "gemini"], default="auto")
    parser.add_argument("--gemini-model", default="gemini-2.5-flash-preview-tts")
    parser.add_argument("--gemini-voice", default="Kore")
    parser.add_argument("--edge-voice", default="id-ID-ArdiNeural")
    args = parser.parse_args()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    api_key = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or ""
    provider = args.provider
    if provider == "auto":
        provider = "gemini" if api_key else "edge"
    if provider == "gemini" and not api_key:
        raise SystemExit("GEMINI_API_KEY is required for --provider gemini")

    print(f"Synthesizing {len(SCENES)} voiceover clips using provider={provider}...")
    timings = []
    cursor = 0.4  # 0.4s visual lead-in before narration starts
    gap = 0.65    # crisp 0.65s breath between scenes

    for sc in SCENES:
        wav_path = OUT_DIR / f"{sc['id']}.wav"
        if provider == "gemini":
            synth_gemini(sc, wav_path, api_key, args.gemini_model, args.gemini_voice)
        else:
            await synth_edge(sc, wav_path, voice=args.edge_voice)
        dur = probe_duration(wav_path)
        entry = {
            "id": sc["id"],
            "file": f"assets/voice/{sc['id']}.wav",
            "audioStart": round(cursor, 2),
            "audioDuration": dur,
            "sceneStart": round(max(0.0, cursor - 0.35), 2),
            "sceneDuration": round(dur + gap + 0.35, 2),
            "text": sc["text"],
        }
        timings.append(entry)
        print(f"  {sc['id']}: audio={dur:.2f}s | scene=[{entry['sceneStart']:.2f}s .. {entry['sceneStart'] + entry['sceneDuration']:.2f}s]")
        cursor += dur + gap

    total_duration = round(cursor + 1.4, 2)
    meta = {"provider": provider, "totalDuration": total_duration, "scenes": timings}
    (OUT_DIR / "timings.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"DONE -> totalDuration={total_duration:.2f}s | saved {OUT_DIR / 'timings.json'}")


if __name__ == "__main__":
    asyncio.run(main())
