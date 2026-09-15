"""Fixed, review-gated eye-health knowledge content.

No approved medical scripts or audio assets are currently checked in. These
entries intentionally expose configuration state only and never call an LLM.
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class KnowledgeCard:
    card_id: str
    title: str
    duration_seconds: int
    summary: str
    audio_url: str | None
    content_version: str
    ready: bool


_PENDING_SUMMARY = "权威、人工审核的固定讲解与音频尚未配置。"
_CARDS = (
    KnowledgeCard("outdoor", "为什么户外活动对眼睛有帮助？", 45, _PENDING_SUMMARY, None, "review-required-v1", False),
    KnowledgeCard("axial-length", "什么是眼轴？", 55, _PENDING_SUMMARY, None, "review-required-v1", False),
    KnowledgeCard("study-break", "学习时怎样安排休息？", 40, _PENDING_SUMMARY, None, "review-required-v1", False),
)


def get_knowledge_cards() -> tuple[KnowledgeCard, ...]:
    return _CARDS
