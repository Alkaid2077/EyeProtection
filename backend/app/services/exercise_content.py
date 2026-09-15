"""Fixed exercise content boundary.

The repository does not currently contain an approved exercise script or audio.
This manifest intentionally contains safe placeholders only. Replacing it with
reviewed copy/audio is an explicit content operation; no LLM is involved.
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class ExerciseContent:
    content_version: str
    section_id: str
    title: str
    illustration_url: str | None
    instruction: str
    safety_note: str
    audio_url: str | None
    ready: bool
    duration_seconds: int


CONTENT_VERSION = "review-required-v1"
_PLACEHOLDER_INSTRUCTION = "审核动作与讲解内容尚未配置，请勿依据此占位内容做动作。"
_SAFETY_NOTE = "正式使用前需替换为权威、人工审核的固定内容；如有不适请立即停止。"

EXERCISE_CONTENT: tuple[ExerciseContent, ...] = tuple(
    ExerciseContent(
        content_version=CONTENT_VERSION,
        section_id=f"section-{index}",
        title=f"第 {index} 节",
        illustration_url=None,
        instruction=_PLACEHOLDER_INSTRUCTION,
        safety_note=_SAFETY_NOTE,
        audio_url=None,
        ready=False,
        duration_seconds=30,
    )
    for index in range(1, 9)
)


def get_exercise_content() -> tuple[ExerciseContent, ...]:
    return EXERCISE_CONTENT


def is_exercise_content_ready(
    content: tuple[ExerciseContent, ...],
    content_version: str | None = None,
) -> bool:
    """Return whether one complete, consistently versioned reviewed course is usable."""
    if not content:
        return False
    versions = {item.content_version for item in content}
    if len(versions) != 1 or (content_version is not None and versions != {content_version}):
        return False
    return all(
        item.ready
        and bool(item.instruction.strip())
        and bool(item.safety_note.strip())
        and bool(item.illustration_url)
        and bool(item.audio_url)
        for item in content
    )
