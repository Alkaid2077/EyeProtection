from datetime import date, datetime, time

from pydantic import BaseModel, ConfigDict, Field, model_validator


class DevAuthRequest(BaseModel):
    dev_subject: str = Field(default="local-parent", min_length=1, max_length=100)


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class ProfileCreate(BaseModel):
    nickname: str = Field(min_length=1, max_length=30)
    birth_year: int = Field(ge=1900, le=2100)
    daily_outdoor_goal_minutes: int = Field(default=120, ge=1, le=1440)


class ProfileUpdate(BaseModel):
    nickname: str | None = Field(default=None, min_length=1, max_length=30)
    birth_year: int | None = Field(default=None, ge=1900, le=2100)
    daily_outdoor_goal_minutes: int | None = Field(default=None, ge=1, le=1440)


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

    @model_validator(mode="after")
    def validate_times(self):
        if (self.start_time is None) != (self.end_time is None):
            raise ValueError("开始时间和结束时间需同时填写或同时留空")
        if self.start_time and self.end_time and self.end_time <= self.start_time:
            raise ValueError("结束时间必须晚于开始时间")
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
    source: str
    created_at: datetime


class DailyMetrics(BaseModel):
    profile_id: int
    date: date
    outdoor_minutes: int
    daily_goal_minutes: int
    remaining_minutes: int
    goal_met: bool

