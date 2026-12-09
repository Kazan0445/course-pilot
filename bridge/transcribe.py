"""Local WebM speech recognition; first use may download model weights."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys


def resolve_ffmpeg():
    explicit = os.environ.get("COURSE_PILOT_FFMPEG")
    if explicit:
        return explicit
    found = shutil.which("ffmpeg")
    if found:
        return found
    if os.name == "nt" and os.environ.get("LOCALAPPDATA"):
        package = Path(os.environ["LOCALAPPDATA"]) / "Microsoft" / "WinGet" / "Packages" / "yt-dlp.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe"
        if package.is_dir():
            matches = sorted(package.rglob("ffmpeg.exe"))
            if matches:
                return str(matches[0])
    raise RuntimeError("FFmpeg не найден. Установите FFmpeg или укажите COURSE_PILOT_FFMPEG.")


def decode_audio(audio_path):
    """Decode with installed FFmpeg, avoiding incompatible PyAV installations."""
    import numpy as np
    source = Path(audio_path).resolve(strict=True)
    if not source.is_file():
        raise RuntimeError("Аудиофайл не найден")
    completed = subprocess.run(
        [resolve_ffmpeg(), "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", str(source),
         "-t", "21601", "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "pipe:1"],
        shell=False, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    if completed.returncode:
        raise RuntimeError("FFmpeg не декодировал запись: " + completed.stderr.decode("utf-8", errors="replace")[-2000:])
    if not completed.stdout or len(completed.stdout) % 4:
        raise RuntimeError("FFmpeg вернул пустую или повреждённую звуковую дорожку")
    if len(completed.stdout) > 6 * 3600 * 16000 * 4:
        raise RuntimeError("Аудиозапись длиннее 6 часов")
    return np.frombuffer(completed.stdout, dtype="<f4")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--audio", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--model-cache", required=True)
    args = parser.parse_args()
    try:
        from faster_whisper import WhisperModel
        from faster_whisper.utils import download_model
    except ImportError:
        raise RuntimeError("Установите локальный ASR: python -m pip install -r requirements-asr.txt")
    requested_model = os.environ.get("COURSE_PILOT_WHISPER_MODEL")
    model_name = requested_model or "base"
    # Reuse complete local caches before any network download. This call is
    # explicitly offline; only WhisperModel below may download a missing model.
    if not Path(model_name).is_dir():
        cached = None
        for candidate in ([model_name] if requested_model else ["base", "small", "tiny", "turbo", "medium", "large-v3"]):
            for cache in (args.model_cache, None):
                try:
                    candidate_path = Path(download_model(candidate, cache_dir=cache, local_files_only=True))
                    if (candidate_path / "model.bin").is_file() and (candidate_path / "config.json").is_file():
                        cached = str(candidate_path)
                        break
                except Exception:
                    pass
            if cached:
                break
        if cached:
            model_name = cached
    language = os.environ.get("COURSE_PILOT_WHISPER_LANGUAGE", "auto").strip()
    waveform = decode_audio(args.audio)
    model = WhisperModel(model_name, device="cpu", compute_type="int8", download_root=args.model_cache)
    segments, info = model.transcribe(waveform, language=None if language in ("", "auto") else language, vad_filter=True, beam_size=5)
    duration = float(info.duration)
    if duration > 6 * 3600:
        raise RuntimeError("Аудиозапись длиннее 6 часов")
    result, total = [], 0
    for segment in segments:
        text = segment.text.strip()
        if not text:
            continue
        total += len(text) + 1
        if total > 200000 or len(result) >= 50000:
            raise RuntimeError("Транскрипт превышает допустимый размер")
        result.append({"start": float(segment.start), "end": float(segment.end), "text": text})
    text = "\n".join(segment["text"] for segment in result)
    if not text.strip():
        raise RuntimeError("Речь не обнаружена. Пустой транскрипт не засчитывается.")
    output = Path(args.output).resolve()
    temporary = output.with_name(output.name + "." + str(os.getpid()) + ".tmp")
    temporary.write_text(json.dumps({"text": text, "segments": result, "duration": duration, "language": info.language}, ensure_ascii=False), encoding="utf-8")
    os.replace(temporary, output)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
