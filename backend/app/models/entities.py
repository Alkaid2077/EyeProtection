from datetime import date, datetime, time

from sqlalchemy import Boolean, Date, DateTime, Float, ForeignKey, Integer, String, Text, Time, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())


class User(TimestampMixin, Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    dev_subject: Mapped[str | None] = mapped_column(String(100), unique=True, nullable=True)
    wechat_openid: Mapped[str | None] = mapped_column(String(128), unique=True, nullable=True)
    nickname: Mapped[str] = mapped_column(String(50), default="")
    avatar_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    profiles: Mapped[list["Profile"]] = relationship(back_populates="user", cascade="all, delete-orphan")


class Profile(TimestampMixin, Base):
    __tablename__ = "profiles"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    profile_type: Mapped[str] = mapped_column(String(20), default="child")
    nickname: Mapped[str] = mapped_column(String(30))
    birth_year: Mapped[int] = mapped_column(Integer)
    birth_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    daily_outdoor_goal_minutes: Mapped[int] = mapped_column(Integer, default=120)
    # Nationwide ranking is an explicit opt-in. Keep the default private.
    leaderboard_enabled: Mapped[bool] = mapped_column(default=False, nullable=False)
    leaderboard_display_nickname: Mapped[str | None] = mapped_column(String(30), nullable=True)
    user: Mapped[User] = relationship(back_populates="profiles")
    outdoor_logs: Mapped[list["OutdoorLog"]] = relationship(cascade="all, delete-orphan")
    vision_records: Mapped[list["VisionRecord"]] = relationship(cascade="all, delete-orphan")
    exercise_plans: Mapped[list["ExercisePlan"]] = relationship(cascade="all, delete-orphan")
    exercise_logs: Mapped[list["ExerciseLog"]] = relationship(cascade="all, delete-orphan")
    outdoor_plans: Mapped[list["OutdoorPlan"]] = relationship(cascade="all, delete-orphan")
    eye_care_logs: Mapped[list["EyeCareLog"]] = relationship(cascade="all, delete-orphan")
    family_binding: Mapped["FamilyBinding"] = relationship(back_populates="profile", uselist=False, cascade="all, delete-orphan")


class OutdoorLog(TimestampMixin, Base):
    __tablename__ = "outdoor_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    profile_id: Mapped[int] = mapped_column(ForeignKey("profiles.id", ondelete="CASCADE"), index=True)
    date: Mapped[date] = mapped_column(Date, index=True)
    start_time: Mapped[time | None] = mapped_column(Time, nullable=True)
    end_time: Mapped[time | None] = mapped_column(Time, nullable=True)
    duration_minutes: Mapped[int] = mapped_column(Integer)
    location_text: Mapped[str | None] = mapped_column(String(100), nullable=True)
    activity_type: Mapped[str | None] = mapped_column(String(50), nullable=True)
    source: Mapped[str] = mapped_column(String(20), default="manual")

class VisionRecord(TimestampMixin, Base):
    __tablename__ = "vision_records"
    id: Mapped[int] = mapped_column(primary_key=True)
    profile_id: Mapped[int] = mapped_column(ForeignKey("profiles.id", ondelete="CASCADE"), index=True)
    exam_date: Mapped[date] = mapped_column(Date, index=True)
    left_visual_acuity: Mapped[float] = mapped_column(Float)
    right_visual_acuity: Mapped[float] = mapped_column(Float)
    left_sphere: Mapped[float | None] = mapped_column(Float, nullable=True)
    right_sphere: Mapped[float | None] = mapped_column(Float, nullable=True)
    left_cylinder: Mapped[float | None] = mapped_column(Float, nullable=True)
    right_cylinder: Mapped[float | None] = mapped_column(Float, nullable=True)
    left_axis: Mapped[int | None] = mapped_column(Integer, nullable=True)
    right_axis: Mapped[int | None] = mapped_column(Integer, nullable=True)
    left_axial_length: Mapped[float | None] = mapped_column(Float, nullable=True)
    right_axial_length: Mapped[float | None] = mapped_column(Float, nullable=True)
    notes: Mapped[str | None] = mapped_column(String(500), nullable=True)


class AIUsage(TimestampMixin, Base):
    __tablename__ = "ai_usage"
    __table_args__ = (UniqueConstraint("user_id", "date", name="uq_ai_usage_user_date"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    date: Mapped[date] = mapped_column(Date, index=True)
    voice_parse_count: Mapped[int] = mapped_column(Integer, default=0)


class ExercisePlan(TimestampMixin, Base):
    __tablename__ = "exercise_plans"
    id: Mapped[int] = mapped_column(primary_key=True)
    profile_id: Mapped[int] = mapped_column(ForeignKey("profiles.id", ondelete="CASCADE"), index=True)
    weekday: Mapped[int] = mapped_column(Integer)
    planned_time: Mapped[time] = mapped_column(Time)
    enabled: Mapped[bool] = mapped_column(default=True)


class ExerciseLog(TimestampMixin, Base):
    __tablename__ = "exercise_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    profile_id: Mapped[int] = mapped_column(ForeignKey("profiles.id", ondelete="CASCADE"), index=True)
    date: Mapped[date] = mapped_column(Date, index=True)
    planned_time: Mapped[time | None] = mapped_column(Time, nullable=True)
    completed_at: Mapped[datetime] = mapped_column(DateTime)
    content_version: Mapped[str] = mapped_column(String(50), default="review-required-v1")


class WeatherCache(Base):
    """Persistent cache for Amap weather/regeo payloads and the daily quota counter.

    Cloud-run multi-instance and restarts must not each pay a fresh upstream call,
    so the previous process-memory cache is replaced by a shared table. Cache rows
    key by ``forecast:{adcode}`` / ``loc:{grid_lat}:{grid_lng}``; the daily quota
    counter reuses this table under ``count:{date}`` (payload holds the integer as
    a string) and naturally rolls over every day via its date key.
    """

    __tablename__ = "weather_cache"
    cache_key: Mapped[str] = mapped_column(String(255), primary_key=True)
    payload: Mapped[str] = mapped_column(Text, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), nullable=False)


class FamilyBinding(TimestampMixin, Base):
    """One binding row per child profile: a fresh 6-digit code lets a parent
    scan/bind; ``parent_user_id`` stays empty until a parent redeems the code."""

    __tablename__ = "family_bindings"
    id: Mapped[int] = mapped_column(primary_key=True)
    profile_id: Mapped[int] = mapped_column(
        ForeignKey("profiles.id", ondelete="CASCADE"), unique=True, index=True
    )
    parent_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    bind_code: Mapped[str | None] = mapped_column(String(12), unique=True, nullable=True)
    code_expires_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    profile: Mapped[Profile] = relationship(back_populates="family_binding")


class OutdoorPlan(TimestampMixin, Base):
    """Fixed daily outdoor slots, grouped by weekday vs weekend; the frontend
    auto-records a log (source='auto_plan') when a slot passes."""

    __tablename__ = "outdoor_plans"
    id: Mapped[int] = mapped_column(primary_key=True)
    profile_id: Mapped[int] = mapped_column(
        ForeignKey("profiles.id", ondelete="CASCADE"), index=True
    )
    weekday_group: Mapped[str] = mapped_column(String(10))
    start_time: Mapped[time] = mapped_column(Time)
    end_time: Mapped[time] = mapped_column(Time)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class EyeCareLog(TimestampMixin, Base):
    """One checked eye-care task for a profile on a date; score aggregation
    lives on the frontend, the backend only stores checked state."""

    __tablename__ = "eye_care_logs"
    __table_args__ = (UniqueConstraint("profile_id", "date", "task_key", name="uq_eye_care_log_profile_date_task"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    profile_id: Mapped[int] = mapped_column(
        ForeignKey("profiles.id", ondelete="CASCADE"), index=True
    )
    date: Mapped[date] = mapped_column(Date, index=True)
    task_key: Mapped[str] = mapped_column(String(30))
    completed_at: Mapped[datetime] = mapped_column(DateTime)
