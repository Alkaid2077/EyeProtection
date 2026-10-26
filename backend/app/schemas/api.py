import datetime as dt
from datetime import date, datetime, time
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.constants import PROFILE_NICKNAME_MAX_LENGTH
from app.core.timeutil import shanghai_today


class DevAuthRequest(BaseModel):
    dev_subject: str = Field(default="local-parent", min_length=1, max_length=100)


class WechatAuthRequest(BaseModel):
    code: str = Field(min_length=1, max_length=512)


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class MeRead(BaseModel):
    id: int
    nickname: str = ""
    avatar_url: str | None = None
    has_wechat: bool = False


class MeUpdate(BaseModel):
    nickname: str | None = Field(default=None, max_length=50)
    # 头像以 base64 dataURL 入库。前端相册选图已 canvas 压到 ≤144px/JPEG0.8(实测数 KB),
    # 但个别低版本基础库压缩失败会回退原图(微信 compressed 常见 200~400KB), 故上限放宽到
    # 400KB 留作兜底; 入库前缀校验仍在 routes.py 保持 data:image/ 不变。
    avatar_url: str | None = Field(default=None, max_length=400000)


class ProfileCreate(BaseModel):
    nickname: str = Field(min_length=1, max_length=PROFILE_NICKNAME_MAX_LENGTH)
    birth_year: int | None = Field(default=None, ge=1900, le=2100)
    birth_date: date | None = None
    daily_outdoor_goal_minutes: int = Field(default=120, ge=1, le=1440)
    leaderboard_enabled: bool = False
    leaderboard_display_nickname: str | None = Field(default=None, min_length=1, max_length=PROFILE_NICKNAME_MAX_LENGTH)

    @field_validator("nickname", "leaderboard_display_nickname")
    @classmethod
    def normalize_nicknames(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not value:
            raise ValueError("昵称不能为空")
        return value

    @model_validator(mode="after")
    def require_public_nickname_when_opted_in(self):
        if self.birth_date is None and self.birth_year is None:
            raise ValueError("请填写出生日期")
        if self.birth_date is not None:
            if self.birth_date > shanghai_today():
                raise ValueError("出生日期不能晚于今天")
            if self.birth_year is not None and self.birth_year != self.birth_date.year:
                raise ValueError("出生年份与出生日期不一致")
        if self.leaderboard_enabled and not self.leaderboard_display_nickname:
            raise ValueError("开启全国榜前请设置公开昵称")
        return self


class ProfileUpdate(BaseModel):
    nickname: str | None = Field(default=None, min_length=1, max_length=PROFILE_NICKNAME_MAX_LENGTH)
    birth_year: int | None = Field(default=None, ge=1900, le=2100)
    birth_date: date | None = None
    daily_outdoor_goal_minutes: int | None = Field(default=None, ge=1, le=1440)
    leaderboard_enabled: bool | None = None
    leaderboard_display_nickname: str | None = Field(default=None, min_length=1, max_length=PROFILE_NICKNAME_MAX_LENGTH)

    @field_validator("nickname", "leaderboard_display_nickname")
    @classmethod
    def normalize_nicknames(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not value:
            raise ValueError("昵称不能为空")
        return value

    @model_validator(mode="before")
    @classmethod
    def reject_explicit_null(cls, data):
        if isinstance(data, dict) and any(value is None for value in data.values()):
            raise ValueError("更新字段不能为 null")
        return data

    @model_validator(mode="after")
    def validate_birth_date(self):
        if self.birth_date is not None:
            if self.birth_date > shanghai_today():
                raise ValueError("出生日期不能晚于今天")
            if self.birth_year is not None and self.birth_year != self.birth_date.year:
                raise ValueError("出生年份与出生日期不一致")
        return self


class ProfileRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    nickname: str
    birth_year: int
    birth_date: date | None
    daily_outdoor_goal_minutes: int
    leaderboard_enabled: bool
    leaderboard_display_nickname: str | None
    created_at: datetime


class OutdoorLogCreate(BaseModel):
    profile_id: int
    date: date
    start_time: time | None = None
    end_time: time | None = None
    duration_minutes: int = Field(gt=0, le=1440)
    location_text: str | None = Field(default=None, max_length=100)
    activity_type: str | None = Field(default=None, max_length=50)
    source: Literal["manual", "timer", "voice", "location", "auto_plan"] = "manual"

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


class OutdoorLogUpdate(BaseModel):
    date: dt.date | None = None
    start_time: time | None = None
    end_time: time | None = None
    duration_minutes: int | None = Field(default=None, gt=0, le=1440)
    location_text: str | None = Field(default=None, max_length=100)
    activity_type: str | None = Field(default=None, max_length=50)

    @model_validator(mode="after")
    def validate_times(self):
        if (self.start_time is None) != (self.end_time is None):
            raise ValueError("开始时间和结束时间需同时填写或同时留空")
        if self.start_time and self.end_time and self.end_time <= self.start_time:
            raise ValueError("结束时间必须晚于开始时间")
        if self.start_time and self.end_time and self.duration_minutes:
            start_minutes = self.start_time.hour * 60 + self.start_time.minute
            end_minutes = self.end_time.hour * 60 + self.end_time.minute
            if end_minutes - start_minutes != self.duration_minutes:
                raise ValueError("时长必须与开始和结束时间一致")
        return self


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


class WeatherRecommendationRequest(BaseModel):
    profile_id: int
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    current_time: datetime | None = None

    @model_validator(mode="after")
    def require_complete_location(self):
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("latitude and longitude must be provided together")
        return self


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
    location_label: str | None = None
    daily_low_temperature_c: float | None = None
    daily_high_temperature_c: float | None = None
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


class LeaderboardEntry(BaseModel):
    """The intentionally small public representation of a ranking entry."""

    display_nickname: str = Field(min_length=1, max_length=PROFILE_NICKNAME_MAX_LENGTH)
    checkin_days: int = Field(ge=0, le=31)
    rank: int = Field(ge=1)


class MonthlyBadge(BaseModel):
    code: Literal["5-days", "10-days", "20-days", "28-days"]
    title: str
    days_required: int = Field(ge=1, le=31)
    earned: bool


class MonthlyLeaderboard(BaseModel):
    profile_id: int
    month: date
    board_type: Literal["friend", "national"]
    scope_note: str
    opted_in: bool
    entries: list[LeaderboardEntry] = Field(default_factory=list)
    current_checkin_days: int
    current_rank: int | None = None
    badges: list[MonthlyBadge] = Field(default_factory=list)


class KnowledgeCardRead(BaseModel):
    card_id: str
    title: str
    duration_seconds: int = Field(ge=1)
    summary: str
    audio_url: str | None
    audio_status: Literal["available", "unavailable"]
    content_version: str
    ready: bool


# ---------- 家庭绑定（家长只读查看孩子档案） ----------


class FamilyBindCodeRequest(BaseModel):
    profile_id: int


class FamilyBindCodeRead(BaseModel):
    code: str
    expires_at: datetime


class FamilyBindRequest(BaseModel):
    code: str = Field(min_length=4, max_length=12)


class FamilyMemberRead(BaseModel):
    profile: ProfileRead
    today_minutes: int


# ---------- 固定户外时段（工作日/周末分组） ----------


class OutdoorPlanCreate(BaseModel):
    profile_id: int
    weekday_group: Literal["weekday", "weekend"]
    start_time: time
    end_time: time
    enabled: bool = True

    @model_validator(mode="after")
    def require_end_after_start(self):
        if self.end_time <= self.start_time:
            raise ValueError("结束时间必须晚于开始时间")
        return self


class OutdoorPlanUpdate(BaseModel):
    weekday_group: Literal["weekday", "weekend"] | None = None
    start_time: time | None = None
    end_time: time | None = None
    enabled: bool | None = None

    @model_validator(mode="before")
    @classmethod
    def reject_explicit_null(cls, data):
        if isinstance(data, dict) and any(value is None for value in data.values()):
            raise ValueError("更新字段不能为 null")
        return data

    @model_validator(mode="after")
    def check_pair_when_both_given(self):
        if self.start_time is not None and self.end_time is not None and self.end_time <= self.start_time:
            raise ValueError("结束时间必须晚于开始时间")
        return self


class OutdoorPlanRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    profile_id: int
    weekday_group: str
    start_time: time
    end_time: time
    enabled: bool
    created_at: datetime
    updated_at: datetime


# ---------- 今日护眼轨迹（勾选式任务） ----------


class EyeCareLogCreate(BaseModel):
    profile_id: int
    date: date
    task_key: str = Field(min_length=1, max_length=30)


class EyeCareLogRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    profile_id: int
    date: date
    task_key: str
    completed_at: datetime
    created_at: datetime
