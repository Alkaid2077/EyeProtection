from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Profile, VisionRecord
from app.schemas.api import VisionTrend, VisionTrendPoint


def list_vision_records(db: Session, profile: Profile) -> list[VisionRecord]:
    return list(
        db.scalars(
            select(VisionRecord)
            .where(VisionRecord.profile_id == profile.id)
            .order_by(VisionRecord.exam_date.desc(), VisionRecord.id.desc())
        ).all()
    )


def build_vision_trend(db: Session, profile: Profile) -> VisionTrend:
    records = db.scalars(
        select(VisionRecord)
        .where(VisionRecord.profile_id == profile.id)
        .order_by(VisionRecord.exam_date.asc(), VisionRecord.id.asc())
    ).all()
    return VisionTrend(
        profile_id=profile.id,
        points=[
            VisionTrendPoint(
                exam_date=record.exam_date,
                left_visual_acuity=record.left_visual_acuity,
                right_visual_acuity=record.right_visual_acuity,
            )
            for record in records
        ],
    )
