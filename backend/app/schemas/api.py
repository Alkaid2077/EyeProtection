from datetime import date, datetime, time
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.constants import PROFILE_NICKNAME_MAX_LENGTH


class DevAuthRequest(BaseModel):
    dev_subject: str = Field(default="local-parent", min_length=1, max_length=100)


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class ProfileCreate(BaseModel):
    nickname: str = Field(min_length=1, max_length=PROFILE_NICKNAME_MAX_LENGTH)
    birth_year: int = Field(ge=1900, le=2100)
    daily_outdoor_goal_minutes: int = Field(default=120, ge=1, le=1440)


class ProfileUpdate(BaseModel):
    nickname: str | None = Field(default=None, min_length=1, max_length=PROFILE_NICKNAME_MAX_LENGTH)
    birth_year: int | None = Field(default=None, ge=1900, le=2100)
    daily_outdoor_goal_minutes: int | None = Field(default=None, ge=1, le=1440)

    @model_validator(mode="before")
    @classmethod
    def reject_explicit_null(cls, data):
        if isinstance(data, dict) and any(value is None for value in data.values()):
            raise ValueError("更新字段不能为 null")
        return data


class ProfileRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    nickname: str
    birth_year: int
    daily_outdoor_goal_minutes: int
    created_at: datetime


class OutdoorLogCreate(BaseModel):
    profile_id: int
    date: date
    start_time: time | None = None
    end_time: time | None = None
    duration_minutes: int = Field(gt=0, le=1440)
    location_text: str | None = Field(default=None, max_length=100)
    activity_type: str | None = Field(default=None, max_length=50)
    source: Literal["manual", "timer", "voice"] = "manual"

    @model_validator(mode="after")
    def validate_times(self):
        if (self.start_time is None) != (self.end_time is None):
            raise ValueError("开始时间和结束时间需同时填写或同时留空")
        if self.start_time and self.end_time and self.end_time <= self.start_time:
            raise ValueError("结束时间必须晚于开始时间")
        if self.start_time and self.end_time:
            start_minutes = self.start_time.hour * 60 + self.start_time.minute
            end_minutes = self.end_time.hour * 60 + self.end_time.minute
            if end_minutes - start_minutes != self.duration_minutes:
                raise ValueError("时长必须与开始和结束时间一致")
        return self


class OutdoorLogRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    profile_id: int
    date: date
    start_time: time | None
    end_time: time | None
    duration_minutes: int
    location_text: str | None
    activity_type: str | None
    source: str
    created_at: datetime


class VisionRecordBase(BaseModel):
    exam_date: date
    left_visual_acuity: float = Field(ge=0, le=6)
    right_visual_acuity: float = Field(ge=0, le=6)
    left_sphere: float | None = Field(default=None, ge=-30, le=30)
    right_sphere: float | None = Field(default=None, ge=-30, le=30)
    left_cylinder: float | None = Field(default=None, ge=-30, le=30)
    right_cylinder: float | None = Field(default=None, ge=-30, le=30)
    left_axis: int | None = Field(default=None, ge=0, le=180)
    right_axis: int | None = Field(default=None, ge=0, le=180)
    left_axial_length: float | None = Field(default=None, ge=10, le=40)
    right_axial_length: float | None = Field(default=None, ge=10, le=40)
    notes: str | None = Field(default=None, max_length=500)


class VisionRecordCreate(VisionRecordBase):
    profile_id: int


class VisionRecordUpdate(BaseModel):
    exam_date: date | None = None
    left_visual_acuity: float | None = Field(default=None, ge=0, le=6)
    right_visual_acuity: float | None = Field(default=None, ge=0, le=6)
    left_sphere: float | None = Field(default=None, ge=-30, le=30)
    right_sphere: float | None = Field(default=None, ge=-30, le=30)
    left_cylinder: float | None = Field(default=None, ge=-30, le=30)
    right_cylinder: float | None = Field(default=None, ge=-30, le=30)
    left_axis: int | None = Field(default=None, ge=0, le=180)
    right_axis: int | None = Field(default=None, ge=0, le=180)
    left_axial_length: float | None = Field(default=None, ge=10, le=40)
    right_axial_length: float | None = Field(default=None, ge=10, le=40)
    notes: str | None = Field(default=None, max_length=500)


class VisionRecordRead(VisionRecordBase):
    model_config = ConfigDict(from_attributes=True)
    id: int
    profile_id: int
    created_at: datetime
    updated_at: datetime


class VisionTrendPoint(BaseModel):
    exam_date: date
    left_visual_acuity: float
    right_visual_acuity: float


class VisionTrend(BaseModel):
    profile_id: int
    points: list[VisionTrendPoint] = Field(default_factory=list)

class DailyMetrics(BaseModel):
    profile_id: int
    date: date
    outdoor_minutes: int
    daily_goal_minutes: int
    remaining_minutes: int
    goal_met: bool

class PeriodMetrics(BaseModel):
    """Deterministic outdoor metrics for one complete calendar period."""

    profile_id: int
    period_type: Literal["week", "month"]
    start_date: date
    end_date: date
    days_in_period: int
    outdoor_total_minutes: int
    daily_average_minutes: float
    goal_days: int
    checkin_days: int
    longest_streak: int
    weekday_average_minutes: float
    weekend_average_minutes: float
    period_over_period_change: float | None = None


class DailyReport(BaseModel):
    profile_id: int
    date: date
    outdoor_minutes: int
    daily_goal_minutes: int
    goal_met: bool
    checkin_earned: bool
    suggestion: str


class PeriodReport(BaseModel):
    profile_id: int
    period_type: Literal["week", "month"]
    start_date: date
    end_date: date
    days_in_period: int
    outdoor_total_minutes: int
    daily_average_minutes: float
    goal_days: int
    checkin_days: int
    longest_streak: int
    weekday_average_minutes: float
    weekend_average_minutes: float
    period_over_period_change: float | None = None
    change_vs_last_week: float | None = None
    change_vs_last_month: float | None = None
    interpretation: str
    interpretation_source: Literal["template", "llm"]


class WeatherHourRead(BaseModel):
    time: datetime
    temperature_c: float
    precipitation_mm: float
    precipitation_probability: int
    uv_index: float
    condition: str


class RecommendationSlotRead(BaseModel):
    start: datetime
    end: datetime
    duration_minutes: int
    weather: WeatherHourRead


class WeatherRecommendation(BaseModel):
    profile_id: int
    date: date
    current_time: datetime
    outdoor_minutes: int
    daily_goal_minutes: int
    remaining_minutes: int
    checkin_earned: bool
    location_available: bool
    weather_available: bool
    current_weather: WeatherHourRead | None = None
    recommended_slots: list[RecommendationSlotRead] = Field(default_factory=list)
    message: str

class ExercisePlanCreate(BaseModel):
    profile_id: int
    weekday: int = Field(ge=0, le=6, description="周一为 0，周日为 6")
    planned_time: time
    enabled: bool = True


class ExercisePlanUpdate(BaseModel):
    weekday: int | None = Field(default=None, ge=0, le=6)
    planned_time: time | None = None
    enabled: bool | None = None

    @model_validator(mode="before")
    @classmethod
    def reject_explicit_null(cls, data):
        if isinstance(data, dict) and any(value is None for value in data.values()):
            raise ValueError("update fields cannot be null")
        return data


class ExercisePlanRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    profile_id: int
    weekday: int
    planned_time: time
    enabled: bool
    created_at: datetime
    updated_at: datetime


class ExerciseLogCreate(BaseModel):
    profile_id: int
    date: date
    planned_time: time | None = None
    completed: bool = False
    content_version: str = Field(min_length=1, max_length=50)


class ExerciseLogRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    profile_id: int
    date: date
    planned_time: time | None
    completed_at: datetime
    content_version: str
    created_at: datetime
    updated_at: datetime


class ExerciseContentRead(BaseModel):
    content_version: str
    section_id: str
    title: str
    illustration_url: str | None
    instruction: str
    safety_note: str
    audio_url: str | None
    audio_status: Literal["unavailable", "available"]
    ready: bool
    duration_seconds: int = Field(ge=1)
