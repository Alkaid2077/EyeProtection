"""Test SiliconFlow TTS API to verify configuration."""
import asyncio
import os
from pathlib import Path

import httpx


async def test_siliconflow_tts():
    """Test TTS with SiliconFlow API."""
    api_key = os.environ.get("AI_API_KEY", "")
    if not api_key:
        raise RuntimeError("AI_API_KEY environment variable is required")
    base_url = "https://api.siliconflow.cn/v1"
    model = "FunAudioLLM/CosyVoice2-0.5B"
    voice = "FunAudioLLM/CosyVoice2-0.5B:alex"

    test_text = "你好，这是户眼侠语音测试。"

    print(f"Testing SiliconFlow TTS API...")
    print(f"  Base URL: {base_url}")
    print(f"  Model: {model}")
    print(f"  Voice: {voice}")
    print(f"  Text: {test_text}")
    print()

    async with httpx.AsyncClient(
        base_url=base_url,
        headers={"Authorization": f"Bearer {api_key}"},
        timeout=30.0,
    ) as client:
        try:
            response = await client.post(
                "/audio/speech",
                json={
                    "model": model,
                    "voice": voice,
                    "input": test_text,
                    "response_format": "mp3",
                },
            )
            response.raise_for_status()

            audio_data = response.content
            print(f"✓ TTS API call succeeded!")
            print(f"  Status code: {response.status_code}")
            print(f"  Content-Type: {response.headers.get('content-type')}")
            print(f"  Audio size: {len(audio_data)} bytes")

            output_path = Path("test_output.mp3")
            output_path.write_bytes(audio_data)
            print(f"  Saved to: {output_path.absolute()}")

            return True
        except httpx.HTTPStatusError as exc:
            print(f"✗ HTTP error: {exc.response.status_code}")
            print(f"  Response: {exc.response.text}")
            return False
        except Exception as exc:
            print(f"✗ Error: {type(exc).__name__}: {exc}")
            return False


if __name__ == "__main__":
    success = asyncio.run(test_siliconflow_tts())
    exit(0 if success else 1)
