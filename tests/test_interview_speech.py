"""Speech regression tests, no credentials or outbound requests required."""
import io
import shutil
import subprocess
import tempfile
import unittest
import wave
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from app.services import interview_media as media


class InterviewSpeechTests(unittest.IsolatedAsyncioTestCase):
    @unittest.skipUnless(shutil.which("ffmpeg"), "ffmpeg required")
    async def test_eight_minutes_are_preserved(self):
        with tempfile.TemporaryDirectory() as folder:
            video = Path(folder) / "answer.webm"
            subprocess.run([
                "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=450",
                "-t", "480", "-c:a", "libopus", str(video),
            ], check=True)
            audio = await media.extract_audio(video, "video/webm")
            with wave.open(io.BytesIO(audio)) as wav:
                self.assertEqual(wav.getnchannels(), 1)
                self.assertEqual(wav.getframerate(), 16000)
                self.assertAlmostEqual(wav.getnframes() / 16000, 480, delta=0.1)
                wav.setpos(479 * 16000)
                self.assertTrue(any(wav.readframes(16000)))

    async def test_late_segments_and_quiet_speech_survive(self):
        job = SimpleNamespace(candidate_id="test", id="test", mime="video/webm")
        result = Mock()
        result.json.return_value = {"language": "ru", "segments": [
            *({"start": i, "end": i + 1, "text": "Пример"} for i in range(301)),
            {"start": None}, {"text": None}, {"start": 330, "end": 331, "text": "Шум",
                                               "no_speech_prob": 0.95, "avg_logprob": -1.5},
            {"start": 474.32, "end": 481, "text": "Завершили в пятницу.",
             "no_speech_prob": 0.82, "avg_logprob": -0.2},
        ]}
        client = SimpleNamespace(post=AsyncMock(return_value=result))
        with patch.object(media, "clip_path"), patch.object(
            media, "extract_audio", return_value=bytes(44 + 480 * 32000)
        ):
            transcript = await media.transcribe(client, job)
        self.assertEqual(len(transcript["segments"]), 302)
        self.assertEqual(transcript["segments"][-1], {
            "start": 474.32, "end": 480, "text": "Завершили в пятницу.",
        })
